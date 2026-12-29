# `make setup` prepares your fork. `make dev` serves the app, `make build` writes dist/, and `make check` runs what CI runs.

REPO := $(shell git remote get-url origin 2>/dev/null | sed -E 's|\.git$$||; s|^.*github\.com[:/]||')
LABELS := wayfinder:map wayfinder:research wayfinder:prototype wayfinder:grilling wayfinder:task check
NPM_CI := npm ci --engine-strict --include=dev --no-audit --no-fund

.PHONY: setup repo skills labels check dev build

setup: repo skills labels

repo:
	@test -n "$(REPO)" || { echo "No GitHub origin remote found. Run this from your clone." >&2; exit 1; }
	gh repo set-default $(REPO)
	gh repo edit $(REPO) --enable-issues

skills:
	npx --yes skills install --agent github-copilot claude-code
	npx --yes skills update -p -y

labels:
	@test -n "$(REPO)" || { echo "No GitHub origin remote found. Run this from your clone." >&2; exit 1; }
	@for label in $(LABELS); do gh label create "$$label" -R $(REPO) --force; done

check:
	$(NPM_CI)
	npm run lint
	npm run typecheck
	npm test
	npm run build

dev: node_modules/.package-lock.json
	npm run dev

build: node_modules/.package-lock.json
	npm run build

# npm rewrites this file on every install, so it marks an install that matches the manifest and lockfile.
node_modules/.package-lock.json: package.json package-lock.json
	$(NPM_CI)
