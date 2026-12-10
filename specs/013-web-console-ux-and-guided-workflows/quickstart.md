# Quickstart Validation Guide: Web Console UX & Guided Workflows (`013`)

**Feature**: `013-web-console-ux-and-guided-workflows`  
**Plan**: [plan.md](./plan.md) | **Data Model**: [data-model.md](./data-model.md)

## 1. Frontend Typecheck, Unit/UX Tests & Production Bundle

```bash
cd frontend && npm run typecheck && npm run test && npm run build
```

**Expected**:
- `tsc --noEmit` exits `0`.
- Vitest passes both `AppSecurityAndFlows.test.tsx` and `GuidedUxAndValidation.test.tsx` (verifying onboarding checklist, relational Product/Vault selectors, preventive client validation, 6-stage change stepper, manual file validation, UTC audit presets, XSS escaping, and zero `localStorage` usage).
- `frontend/dist/index.html` + assets compile cleanly.

## 2. Backend Security & Full Regression Gate (`001`–`012`)

```bash
.venv/bin/pytest -q backend/tests/security/test_web_api_security.py backend/tests/integration/test_web_app_e2e.py
.venv/bin/pytest -q
```

**Expected**:
- Static scan confirms `0` `dangerouslySetInnerHTML`, `0` `localStorage`, and `0` `sessionStorage` in `frontend/src/`.
- All `264+` backend tests pass with zero regressions.

## 3. Manual Browser Walkthrough

```bash
.venv/bin/uvicorn backend.app.web_api.main:app --host 127.0.0.1 --port 8090
```

Open `http://127.0.0.1:8090`, sign in with `customer@enaex.local` / `customer1234`, and follow the 5-step Setup Checklist on **Resumen** (`Vault → Producto → Repositorio Git → Manual → Chat/Cambio`).
