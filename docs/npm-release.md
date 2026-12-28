# Release Placement Kit through GitHub Actions

This release workflow only runs when a maintainer dispatches it. **Verify** is the default and cannot publish. **Stage** submits a new release tarball to npm for a maintainer's separate approval. Neither mode republishes `1.0.0`, modifies a GitHub tag or release, or uses a long-lived npm access token.

## Set up GitHub once

1. Merge the reviewed workflow into `soumyachk101/placementkit`'s `main` branch. In **Actions → Placement Kit npm release**, choose `main` and **verify**. Leave `version` blank unless checking a specific version. Verify uses no npm credentials, OIDC tokens, environment approvals, or branch protection and never stages anything.
2. Protect `main` before using **stage**. In **Settings → Rules → Rulesets**, create an active ruleset targeting `main` with **Block force pushes** and **Restrict deletions**.
3. In **Settings → Environments**, create **`npm-release`** before saving npm trust. Under **Deployment branches and tags**, select **Selected branches and tags** and add a **Branch** rule named exactly `main`. Add an authorized release reviewer and disable administrative bypass where supported. Only `soumyachk101` can dispatch or rerun stage mode. Enable **Prevent self-review** only if another authorized reviewer can approve.
4. Inside **`npm-release` → Environment variables**, add `PLACEMENTKIT_NPM_STAGE_ENABLED` = `true` only once the protections above are in place and a new release is ready to stage. Do not set a repository-level variable with that name. No GitHub secret or npm token is needed.

## Connect npm Trusted Publishing

In `placementkit` package settings on npmjs.com, open **Trusted publishing** and add **GitHub Actions** with these exact, case-sensitive values:

| npm field | Value |
| --- | --- |
| Organization or user | `soumyachk101` |
| Repository | `placementkit` |
| Workflow filename | `publish.yml` (`.github/workflows/publish.yml`) |
| Environment | `npm-release` |
| Permissions | Stage only (leave direct `npm publish` and `npm dist-tag` disabled) |

Complete the first trusted staged release within two days of saving the connection (npm expires unused connections). After verifying the first trusted release, consider enabling **Require two-factor authentication and disallow tokens** in npm package settings.

## Release a new version

1. Bump the version in a PR across all five synced files: `package.json`, `plugin.json`, `.claude-plugin/plugin.json`, `skills/index.json`, and `mcp/server.js`.
2. After merging to protected `main`, run **verify** with the exact new version. It runs `npm test`, `node tools/validate-pkg.js --strict`, verifies the exact tarball allowlist and `bin/install.js` executable mode, smoke-tests installing a skill and pinging the MCP server from the packed tarball, and logs the archive SHA-256.
3. Run the same workflow on `main` with **stage** and the exact new version. The verify job confirms the version is newer than `1.0.0` and every published stable version on npm. Approve the **npm-release** environment gate on GitHub; the stage job downloads the same-run artifact, checks its SHA-256, and runs `npm stage publish`.
4. Open **Staged Packages** on npmjs.com (or use `npm stage view <stage-id>` / `npm stage download <stage-id>`), confirm the package name, version, contents, provenance, and SHA-256 match the Actions run, then approve with 2FA (or `npm stage approve <stage-id>`).
5. After approval, confirm `npm view placementkit version` and test `npx placementkit --version` outside the repo checkout. Create the `vX.Y.Z` GitHub tag/release after verification.
