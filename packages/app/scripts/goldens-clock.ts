// The screen goldens and Vitest use UTC (`vitest.config.ts`). Set the zone
// before the scenario modules load: they draw a durable lane's local done
// time into a fixed string at module scope.
process.env.TZ = 'UTC'
