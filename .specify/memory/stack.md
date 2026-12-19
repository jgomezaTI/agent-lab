# Selected MAS Stack

**Canonical ID**: `nestjs-react`
**Display Name**: NestJS + React (API + SPA)
**Selected During**: `specify init --stack nestjs-react`

## Summary

Monorepo with NestJS API backend (Prisma, PostgreSQL) and React SPA frontend communicating over HTTP.

## Purpose

Full-stack TypeScript applications structured as a monorepo with separated backend and frontend: `apps/api` (NestJS + Prisma + PostgreSQL REST API with OpenAPI) and `apps/web` (React + Vite SPA). Unlike Laravel + Inertia + React which is a single server-rendered application, this stack produces a decoupled API consumed by an independent SPA over HTTP with typed clients generated from OpenAPI.

## Fixed Stack Boundaries

- Monorepo structure: `apps/api` for NestJS backend, `apps/web` for React frontend.
- NestJS with Express adapter is the API boundary; Prisma ORM is the exclusive data access layer.
- PostgreSQL is the database; schema changes require `prisma migrate` with reviewed migration files.
- REST is the API style with mandatory OpenAPI documentation via `@nestjs/swagger`.
- React + Vite + TypeScript is the frontend boundary; API access uses typed clients generated from OpenAPI.
- Authentication uses HttpOnly cookies with CSRF protection; no JWT storage in localStorage.
- CORS is configured with explicit origin allowlist matching the frontend deployment URL.

## Use This Stack For

- The project requires a decoupled API that can serve multiple clients (web, mobile, third-party integrations) independently.
- The backend needs PostgreSQL persistence with Prisma ORM, explicit migrations, and clean separation from presentation concerns.
- The frontend is a React TypeScript SPA built with Vite that consumes the API with typed clients generated from OpenAPI.
- The architecture benefits from independent deployment, scaling, and team ownership of API vs. frontend.

## Do Not Use This Stack For

- Moodle plugin or portal requests that need to live inside Moodle's ecosystem and Bootstrap 5 reality.
- Legacy CakePHP 2.x enhancements where compatibility matters more than adopting the modern stack.
- Laravel + Inertia + React projects where server-driven rendering with Inertia is the established pattern and a separate API is not needed.
- Simple admin panels or internal tools where a monolithic server-rendered approach (Laravel + Inertia) is more appropriate than a decoupled SPA.

## Plan Validation

`speckit-plan` MUST validate proposed implementation plans against this stack. It MUST NOT ask the user to choose a replacement stack during planning.
