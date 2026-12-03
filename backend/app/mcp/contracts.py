from __future__ import annotations

from copy import deepcopy
import json
import re
from typing import Any

from .errors import RuntimeErrorException, SemanticRuntimeError, make_payload_too_large_error

_PAGINATION_PARAM_KEYS = frozenset({"offset", "page", "cursor"})


def _matches_type(value: Any, expected_type: str | list[str]) -> bool:
    if isinstance(expected_type, list):
        return any(_matches_type(value, t) for t in expected_type)
    if expected_type == "object":
        return isinstance(value, dict)
    if expected_type == "array":
        return isinstance(value, list)
    if expected_type == "string":
        return isinstance(value, str)
    if expected_type == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected_type == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected_type == "boolean":
        return isinstance(value, bool)
    if expected_type == "null":
        return value is None
    return True


def _validate_value(
    value: Any,
    schema: dict[str, Any],
    path: str,
    errors: list[tuple[str, str]],
    *,
    strict_additional: bool,
) -> None:
    if not isinstance(schema, dict):
        return

    if "const" in schema and value != schema["const"]:
        errors.append((path, f"must equal {schema['const']!r}"))
        return

    if "enum" in schema and value not in schema["enum"]:
        errors.append((path, f"must be one of {schema['enum']!r}"))
        return

    if "type" in schema and not _matches_type(value, schema["type"]):
        errors.append((path, f"expected type {schema['type']!r}"))
        return

    if isinstance(value, str):
        if "minLength" in schema and len(value) < int(schema["minLength"]):
            errors.append((path, f"length must be >= {schema['minLength']}"))
        if "maxLength" in schema and len(value) > int(schema["maxLength"]):
            errors.append((path, f"length must be <= {schema['maxLength']}"))
        if "pattern" in schema and re.search(str(schema["pattern"]), value) is None:
            errors.append((path, f"does not match required pattern {schema['pattern']!r}"))

    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append((path, f"must be >= {schema['minimum']}"))
        if "maximum" in schema and value > schema["maximum"]:
            errors.append((path, f"must be <= {schema['maximum']}"))
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            errors.append((path, f"must be > {schema['exclusiveMinimum']}"))
        if "exclusiveMaximum" in schema and value >= schema["exclusiveMaximum"]:
            errors.append((path, f"must be < {schema['exclusiveMaximum']}"))

    if isinstance(value, list):
        if "minItems" in schema and len(value) < int(schema["minItems"]):
            errors.append((path, f"must contain at least {schema['minItems']} items"))
        if "maxItems" in schema and len(value) > int(schema["maxItems"]):
            errors.append((path, f"must contain at most {schema['maxItems']} items"))
        item_schema = schema.get("items")
        if isinstance(item_schema, dict):
            for idx, item in enumerate(value):
                _validate_value(
                    item,
                    item_schema,
                    f"{path}[{idx}]",
                    errors,
                    strict_additional=strict_additional,
                )

    if isinstance(value, dict):
        props = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
        required = schema.get("required") if isinstance(schema.get("required"), list) else []
        for req_field in required:
            if req_field not in value or value[req_field] is None:
                errors.append((f"{path}.{req_field}" if path else req_field, "is required"))

        addl = schema.get("additionalProperties", not strict_additional if props else True)
        for key, item_val in value.items():
            child_path = f"{path}.{key}" if path else key
            if key in props:
                _validate_value(
                    item_val,
                    props[key],
                    child_path,
                    errors,
                    strict_additional=strict_additional,
                )
            elif addl is False:
                errors.append((child_path, "unexpected property not permitted by schema"))
            elif isinstance(addl, dict):
                _validate_value(
                    item_val,
                    addl,
                    child_path,
                    errors,
                    strict_additional=strict_additional,
                )


def validate_input_arguments(
    arguments: Any,
    input_schema: dict[str, Any],
    *,
    trace_id: str,
) -> dict[str, Any]:
    """Strictly validate invocation arguments against the tool's declared input schema (FR-009)."""
    if not isinstance(arguments, dict):
        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message="Tool arguments must be a JSON object.",
                trace_id=trace_id,
                hint={"invalid_fields": ["arguments"]},
            ),
            internal_reason="arguments_not_object",
        )

    errors: list[tuple[str, str]] = []
    _validate_value(arguments, input_schema, "", errors, strict_additional=True)
    if errors:
        invalid_fields = sorted({field for field, _ in errors if field})
        details = [f"{field}: {msg}" if field else msg for field, msg in errors[:10]]
        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message="Tool invocation arguments failed input schema validation.",
                trace_id=trace_id,
                hint={"invalid_fields": invalid_fields, "details": details},
            ),
            internal_reason=f"input_validation_failed:{'; '.join(details)}",
        )
    return deepcopy(arguments)


def _project_value(value: Any, schema: dict[str, Any]) -> Any:
    if not isinstance(schema, dict):
        return deepcopy(value)

    if isinstance(value, dict):
        props = schema.get("properties")
        if isinstance(props, dict) and props:
            addl = schema.get("additionalProperties", False)
            projected: dict[str, Any] = {}
            for key, item_val in value.items():
                if key in props:
                    projected[key] = _project_value(item_val, props[key])
                elif addl is True:
                    projected[key] = deepcopy(item_val)
                elif isinstance(addl, dict):
                    projected[key] = _project_value(item_val, addl)
            return projected
        return deepcopy(value)

    if isinstance(value, list):
        item_schema = schema.get("items")
        if isinstance(item_schema, dict):
            return [_project_value(item, item_schema) for item in value]
        return deepcopy(value)

    return deepcopy(value)


def project_and_validate_output(
    raw_output: Any,
    output_schema: dict[str, Any],
    *,
    trace_id: str,
) -> dict[str, Any]:
    """Project downstream tool response to declared output contract and validate strictly (FR-010)."""
    if not isinstance(raw_output, dict):
        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="connector_error",
                retryable=False,
                safe_message="Tool returned a malformed non-object output payload.",
                trace_id=trace_id,
            ),
            internal_reason="tool_output_not_object",
        )

    projected = _project_value(raw_output, output_schema)
    errors: list[tuple[str, str]] = []
    _validate_value(projected, output_schema, "", errors, strict_additional=False)
    if errors:
        details = [f"{field}: {msg}" if field else msg for field, msg in errors[:10]]
        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="connector_error",
                retryable=False,
                safe_message="Tool output failed output contract validation.",
                trace_id=trace_id,
                hint={"contract_violations": details},
            ),
            internal_reason=f"output_validation_failed:{'; '.join(details)}",
        )
    return projected


def _max_array_length(value: Any) -> int:
    if isinstance(value, list):
        nested = max((_max_array_length(item) for item in value), default=0)
        return max(len(value), nested)
    if isinstance(value, dict):
        return max((_max_array_length(v) for v in value.values()), default=0)
    return 0


def enforce_payload_bounds(
    *,
    projected_output: dict[str, Any],
    arguments: dict[str, Any],
    max_items: int,
    max_payload_bytes: int,
    total_available: int | None,
    trace_id: str,
) -> int:
    """Enforce strict non-truncating max_items and max_payload_bytes bounds (FR-010).

    Returns serialized UTF-8 payload byte size when within bounds; otherwise raises
    retryable `payload_too_large` with pagination/limit hints and `total_available`.
    """
    serialized = json.dumps(projected_output, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    payload_bytes = len(serialized)
    observed_items = _max_array_length(projected_output)

    # Hard ceiling: never unilaterally truncate when returned payload exceeds bounds
    if observed_items > max_items or payload_bytes > max_payload_bytes:
        raise make_payload_too_large_error(
            trace_id=trace_id,
            max_items_limit=max_items,
            max_payload_bytes=max_payload_bytes,
            total_available=total_available if total_available is not None else observed_items,
            observed_items=observed_items,
            observed_bytes=payload_bytes,
        )

    # Downstream overflow without Stage-2 bounded/paginated request
    if total_available is not None and total_available > max_items:
        has_pagination_param = any(
            k in arguments and arguments[k] is not None for k in _PAGINATION_PARAM_KEYS
        )
        caller_requested_smaller_slice = (
            isinstance(arguments.get("max_items"), int)
            and not isinstance(arguments.get("max_items"), bool)
            and int(arguments["max_items"]) < max_items
        )
        if not has_pagination_param and not caller_requested_smaller_slice:
            raise make_payload_too_large_error(
                trace_id=trace_id,
                max_items_limit=max_items,
                max_payload_bytes=max_payload_bytes,
                total_available=total_available,
                observed_items=observed_items,
                observed_bytes=payload_bytes,
            )

    return payload_bytes
