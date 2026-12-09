// Loads the local environment for database-backed suites (docs/TESTING.md §2).
import "dotenv/config";

process.env.APP_ENV = process.env.APP_ENV ?? "local";
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? "warn";

// Tests never read provider credentials; the mock adapters are the only allowed sources.
process.env.LLM_PROVIDER = "mock";
process.env.INTEGRATIONS_MODE = "mock";
