# Invoice BizFolio

GST billing for Indian small businesses. Manage customers and items, issue invoices and credit notes, and export GST reports. The app uses Next.js, TypeScript, PostgreSQL and Drizzle ORM.

## How the pieces fit

An invoice starts as a draft. Finalization assigns its number and records the amounts in PostgreSQL. The archived PDF is a separate file. The [invoice lifecycle](docs/ARCHITECTURE.md#system-overview) explains why the database and documents have different recovery paths.

## Start locally

1. Install Node.js 24 and the pnpm version pinned in `package.json`. Run `corepack enable` and `pnpm install --frozen-lockfile`.
2. For first use, follow [Development setup](docs/DEVELOPMENT.md#local-setup) for the isolated Development database, authentication and local Redis. Preserve existing environment files.
3. With the Development services running, use `pnpm dev` and open [localhost](http://localhost:3000). Run `pnpm verify` before pushing changes.

## Documentation

Before finishing a change, use the [documentation maintenance guide](docs/DEVELOPMENT.md#documentation-maintenance) to decide whether any instructions need updating and where they belong.

| Task | Guide |
| --- | --- |
| Understand the application and service boundaries | [Architecture](docs/ARCHITECTURE.md) |
| Set up a machine, find a script or change the schema | [Development](docs/DEVELOPMENT.md) |
| Choose an environment file or look up a setting | [Environment variables](docs/ENVIRONMENT_VARIABLES.md) |
| Check a backup, restore locally or start Staging | [Application operations](docs/APPLICATION_OPERATIONS_GUIDE.md) |
| Prepare a release or migrate the database | [Release procedure](docs/APPLICATION_OPERATIONS_GUIDE.md#7-release-to-production) · [Migrations](docs/APPLICATION_OPERATIONS_GUIDE.md#database-migrations-production) |
| Verify changes | [Testing](docs/TESTING.md) · [Isolated E2E](docs/TESTING.md#isolated-e2e) |
| Review business rules and safeguards | [GST](docs/GST_COMPLIANCE_NOTES.md) · [Dependencies](docs/security/dependencies.md) |
| Understand proposed retention rules | [Long-term retention proposal](docs/proposals/LONG_TERM_DATA_RETENTION.md) |

## Operating boundaries

Production uses manual releases. Keep Staging suspended between sessions and run automated browser tests against isolated E2E only. Never commit private environment values or backup files. Keep the credential inventory outside Git.
