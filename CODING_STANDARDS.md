# Review standards

- Follow [Code style](AGENTS.md#code-style) and the repository configuration.
  Check behavior against the issue and [domain vocabulary](CONTEXT.md).
- Verify [module ownership](docs/agents/architecture.md) and the import rules
  enforced by [the layer test](tests/src/layer-boundary.test.ts).
- For pipeline changes check the affected [decisions](docs/adr/README.md)
  and [operational constraints](docs/lessons.md). Prefer an observable regression
  case at the boundary that can fail.
- Keep live documentation, comments and diagnostics accurate. Check that paths,
  commands and field names still resolve. Historical ADRs describe their own
  revision. Record a superseding decision in the index instead of rewriting history.
- Review README changes against [the product guide](docs/readme-styleguide.md).
