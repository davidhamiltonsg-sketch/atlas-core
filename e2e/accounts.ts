// The accounts the browser tests sign in with, shared by the specs, the CI seed
// (scripts/ci-seed.ts) and playwright.config.ts. They exist only in the throwaway CI database.
//
// The Silicon Brick Road owner is a test-only address: the real owner's login is blocked
// (lib/access.ts), and the tests must not depend on who is allowed to sign in this month.
// playwright.config.ts points the app at it through SBR_OWNER_EMAIL.
export const CI_ATLAS = {
  email: "davidhamiltonsg@gmail.com",
  password: process.env.CI_ATLAS_PASSWORD ?? "ci-smoke-test-password",
}
export const CI_SBR = {
  email: "sbr-owner@ci.test",
  password: process.env.CI_SBR_PASSWORD ?? "ci-smoke-test-password",
}
