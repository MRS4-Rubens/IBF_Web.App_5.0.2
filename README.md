# Invoice BizFolio

GST billing for Indian small businesses. Manage customers and items, issue invoices and credit notes, and export GST reports. The app uses Next.js, TypeScript, PostgreSQL and Drizzle ORM.

## Start locally

1. Install Node.js 24 and the pnpm version pinned in `package.json`. Run `corepack enable` and `pnpm install`.
2. For first use, follow [Development setup](docs/DEVELOPMENT.md#local-setup) for the isolated Development database, authentication and local Redis. Preserve existing environment files.
3. With the Development services running, use `pnpm dev` and open [localhost](http://localhost:3000). Run `pnpm verify` before pushing changes.

## Documentation

| Task | Guide |
| --- | --- |
| Understand the application and service boundaries | [Architecture](docs/ARCHITECTURE.md) |
| Set up a machine, find a script or change the schema | [Development](docs/DEVELOPMENT.md) |
| Find a variable and its source | [Environment variables](docs/ENVIRONMENT_VARIABLES.md) |
| Check a backup, restore locally or start Staging | [Application operations](docs/APPLICATION_OPERATIONS_GUIDE.md) |
| Prepare a release or run a migration | [Deployment](docs/DEPLOYMENT.md) |
| Verify changes | [Testing](docs/TESTING.md) · [Isolated E2E](docs/E2E_SETUP.md) · [Browser suite](e2e/README.md) |
| Review business rules and safeguards | [GST](docs/GST_COMPLIANCE_NOTES.md) · [Dependencies](docs/security/dependencies.md) |
| Understand proposed retention rules | [Long-term retention proposal](docs/proposals/LONG_TERM_DATA_RETENTION.md) |

## Operating boundaries

Production uses manual releases. Keep Staging suspended between sessions and run automated browser tests against isolated E2E only. Never commit private environment values or backup files. Keep the credential inventory outside Git.
