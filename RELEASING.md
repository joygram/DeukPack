# Releasing

## Version

- Source of truth: `package.json` `version`
- Tag: `vX.Y.Z`, on the commit whose `package.json` carries that version

## Before a release

```bash
mise install
npm ci
npm run verify        # audit, document boundary, typecheck, compile grid, round-trip gates
npm run build         # dist/
npm pack --dry-run    # check the file list
```

- `npm run verify` must exit 0
- The README support matrix lists only cells whose gate passed

## Release

```bash
npm version <patch|minor|major>
git push origin main --follow-tags
```

- npm: the published GitHub release runs `.github/workflows/publish.yml`, which publishes that version
- No token, no `npm login`: npm trusted publishing (OIDC) for `joygram/DeukPack`, workflow `publish.yml`
- Rerun by hand: Actions, "Publish to npm", Run workflow
