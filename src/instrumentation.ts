// Runs once when the Node server starts (not in the browser nor at the edge). The steps, their order and their error isolation live in src/core/startupSteps.ts.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { runStartupSteps } = await import("@/core/startupSteps");
  await runStartupSteps();
}
