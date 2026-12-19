# MAS Language Policy

**Artifact Language**: `en` (English)
**Product Locale**: `es-CL` (Spanish — Chile)

## Purpose

MAS projects separate **conversation language** from **persisted artifact language** from **product copy locale**. Agents must follow all three zones consistently.

## Three Language Zones

### 1. Conversation (match the user)

- Respond to the user in the language they use (Spanish, Catalan, English, etc.).
- Clarifying questions, summaries, and status updates belong in the user's language.
- When the user switches language mid-session, follow their most recent messages.

### 2. Persisted Artifacts (English only)

Write and update these exclusively in English:

- `.specify/memory/*` (constitution, stack memory, this file)
- Feature `spec.md`, `plan.md`, `tasks.md`, checklists, and related SDD artifacts
- Branch short names, file paths, API identifiers, and language string **keys**

Requirements, user stories, acceptance criteria, functional requirements, and technical plans MUST be expressed in English even when the user described them in another language. Translate faithfully; do not drop nuance—ask in the user's language when meaning is ambiguous, then record the resolved requirement in English.

### 3. User-Facing Copy (product locale)

Text that end users see in the application stays in the **product locale** (`es-CL` by default), quoted verbatim:

- Button labels, titles, help text, validation messages, empty states
- Notification and error strings shown in the UI
- Marketing or instructional copy embedded in the product

Do **not** translate product copy into English inside specs or plans. Capture it in dedicated sections (see spec and plan templates) with literal quoted strings.

## Technical Identifiers

Always use English for:

- Git branch short names (e.g., `user-auth`, not `autenticacion-usuario`)
- File and directory names
- Code symbols, database columns, API endpoints where applicable
- Moodle language string keys (e.g., `pluginname:submit`) — keys in English; values in the product locale

## Moodle Language Strings

For Moodle stacks (`moodle3`, `moodle5-plugin`, `moodle5-portal`):

- Define new strings in `lang/en/` with English identifier keys.
- Provide product-locale values in `lang/es/` (or the project's `es-CL` locale).
- List new or changed strings in the plan's **Language Strings & User-Facing Copy** section and in the spec's **User-Facing Copy** section.

## Consumption

| Workflow Stage | Read This File |
| --- | --- |
| All MAS workflow commands | `.specify/memory/language-policy.md` |
| `speckit-specify`, `speckit-clarify` | Apply conversation + artifact rules |
| `speckit-plan`, `speckit-tasks`, `speckit-implement` | English artifacts; preserve product copy |
| `speckit-checklist` | Validate English artifacts + separated localized copy |

Machine-readable defaults: `.specify/init-options.json` keys `artifact_language` and `product_locale`.
