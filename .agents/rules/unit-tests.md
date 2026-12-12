---
trigger: always_on
---

# Always Add Complete Unit Tests

Whenever creating or modifying any code module, library, API route, or bug fix in this workspace:

1. **Always write complete unit/integration tests** covering:
   - Happy paths and expected return shapes.
   - Edge cases, boundary values, and idempotency/retry behavior.
   - Error paths, validation failures, auth/permission denials, and conflict states.
2. **Run and verify all relevant test suites** (`pnpm test:shared`, `pnpm test:api`, `go test ./...`, etc.) alongside `pnpm typecheck` before considering a task complete or committing.
3. **Never skip tests** for new modules or behavior changes — if a subsystem cannot be tested automatically in the current environment, explicitly state why.
