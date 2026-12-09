# Guía de Despliegue y Validación en Staging Real (`008`)

**Propósito**: Conectar los 6 planos de AgentLab (`control-plane-ops-console`, `mcp-gateway`, `knowledge-mcp`, `operational-mcp-runtime`, `support-agent` y `pilot-product-bridge`) a tu entorno real de **staging** (PostgreSQL + `pgvector`, S3/MinIO, IdP OIDC/JWKS, HashiCorp Vault, Slack, SIEM y API staging del producto piloto), ejecutar el benchmark comparativo con proveedores LLM reales y verificar la puerta de salida productiva (`ProductionReadinessGate`).

---

## 1. Preparar variables de entorno de staging (sin commitear secretos)

```bash
cp deploy/staging.env.example deploy/staging.env
# Edita deploy/staging.env con tus endpoints HTTPS reales y secretos inyectados desde Vault.
# Asegúrate de que deploy/staging.env NO se agregue a git.
```

Valida la configuración antes de levantar servicios (en modo `live` exige HTTPS en todos los endpoints externos, bloquea placeholders `REPLACE_*` y rechaza secretos de desarrollo):

```bash
.venv/bin/python -m deploy.staging_preflight \
  --check-env \
  --mode live \
  --env-file deploy/staging.env
```

*(Para probar localmente en seco sin red externa, usa `--mode offline`.)*

---

## 2. Desplegar el stack multi-plano en staging

### Con Docker Compose (6 planos aislados)

```bash
docker compose \
  -f deploy/docker-compose.yml \
  -f deploy/docker-compose.staging.yml \
  --env-file deploy/staging.env \
  up -d --build
```

Verifica los healthchecks (`/health/live`, `/health/ready`, `/metrics`):

```bash
curl -fsS http://127.0.0.1:8081/health/ready  # control-plane-ops-console
curl -fsS http://127.0.0.1:8082/health/ready  # mcp-gateway
curl -fsS http://127.0.0.1:8085/health/ready  # support-agent
```

### Con Kubernetes (NetworkPolicies zero-trust)

```bash
kubectl apply -f deploy/network-policies.yaml
kubectl apply -f deploy/network-policies.staging.yaml
```

---

## 3. Ejecutar el benchmark comparativo con modelos reales (`SC-004`)

1. Reemplaza o amplía [evals/datasets/pilot_live_benchmark.json](../../evals/datasets/pilot_live_benchmark.json) con preguntas reales anonimizadas y tiempos base humanos de tu producto piloto.
2. Configura tu proxy central **LiteLLM** en `deploy/staging.env` (`AGENTLAB_LLM_BASE_URL`, `AGENTLAB_LLM_API_KEY`, `AGENTLAB_LLM_MODEL_ECONOMIC` y `AGENTLAB_LLM_MODEL_ADVANCED`) —o alternativamente claves directas de proveedores autorizados para tu región— y ajusta `AGENTLAB_EVAL_MAX_BUDGET_USD`.
3. Ejecuta el benchmark en vivo bajo `PreLlmComplianceGuard`:

```bash
.venv/bin/python -m deploy.staging_preflight \
  --run-benchmark \
  --live-llm \
  --env-file deploy/staging.env \
  --dataset evals/datasets/pilot_live_benchmark.json \
  --output evals/reports/008-multi-model-benchmark-live.md \
  --budget 5.0
```

La corrida detiene automáticamente el gasto antes de superar `--budget` (`status: incomplete_budget_cap`) y falla en duro (`status: failed_safety_gate`) ante cualquier cita fabricada, fuga entre tenants o bypass de prompt injection.

---

## 4. Ejecutar pruebas de seguridad, simulacro `< 5m` y carga de 50 usuarios

```bash
.venv/bin/pytest \
  backend/tests/security/test_readiness_compliance_and_incident_drill.py \
  backend/tests/evals/test_pilot_benchmark_and_load_eval_suite.py \
  backend/tests/integration/test_runtime_boundary.py \
  -v
```

---

## 5. Firma del Paquete de Preparación Productiva (`SC-002`)

1. Revisa y actualiza con los responsables reales (Seguridad, Operaciones, Dueño de Producto y Legal/Privacidad) el manifiesto [configs/readiness/pilot-staging.readiness.json](../../configs/readiness/pilot-staging.readiness.json) apuntando `eval_report_path` al reporte aprobado.
2. Ejecuta la compuerta automatizada antes de cualquier promoción a producción:

```bash
.venv/bin/python -m deploy.staging_preflight \
  --check-readiness \
  --manifest configs/readiness/pilot-staging.readiness.json
```

Si falta cualquier artefacto obligatorio, firma de aprobador o evidencia `PASS / 0 failures`, la compuerta devuelve código de salida `1` bloqueando la promoción.
