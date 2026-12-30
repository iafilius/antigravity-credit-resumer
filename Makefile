.PHONY: install build build-plugin package package-bundle install-brew-local publish clean validate install-ide install-app install-cli help sync push-github release-brew docs-diagrams docs-pdf docs-check docs

# Default target
all: build

help:
	@echo "Available Makefile targets:"
	@echo "  install      - Install npm dependencies"
	@echo "  build        - Compile the IDE extension, App Plugin Sidecar, and CLI"
	@echo "  build-plugin - Assemble the native Antigravity App Plugin bundle in dist/antigravity-plugin/"
	@echo "  package      - Package the IDE extension into a .vsix file"
	@echo "  publish      - Package and publish to Open VSX (requires TOKEN=<token>)"
	@echo "  validate     - Validate OpenSpec specifications"
	@echo "  install-ide  - Install packaged .vsix extension into Antigravity IDE"
	@echo "  install-app  - Install native Antigravity App Plugin into ~/.gemini/config/plugins/antigravity-credit-resumer"
	@echo "  install-cli  - Symlink agy-resumer CLI into /usr/local/bin or ~/.local/bin"
	@echo "  sync         - Sync production source code, plugin, and docs to publish/ with privacy gate"
	@echo "  push-github  - Sync, stage, commit, and push public sub-repo to GitHub"
	@echo "  release-brew - Package VSIX, compute sha256, and update Homebrew tap formula"
	@echo "  docs-diagrams- Validate ArchiMate XML and render all ArchiMate, D2, and Python graph SVGs"
	@echo "  docs-pdf     - Build the Executive A4 Solution Architecture PDF via pandoc + weasyprint"
	@echo "  docs-check   - Run relative-link, print-hygiene, and privacy checks across docs/"
	@echo "  docs         - Run docs-diagrams, docs-pdf, and docs-check end-to-end"
	@echo "  clean        - Clean build artifacts (dist, out, node_modules, vsix, publish)"

install:
	npm install --legacy-peer-deps

build: install
	npm run compile

build-plugin:
	npm run compile
	rm -rf dist/antigravity-plugin
	mkdir -p dist/antigravity-plugin/assets dist/antigravity-plugin/sidecars/resumer dist/antigravity-plugin/skills/credit-resumer
	cp plugin/plugin.json dist/antigravity-plugin/plugin.json
	cp plugin/assets/logo.svg dist/antigravity-plugin/assets/logo.svg
	cp plugin/sidecars/resumer/sidecar.json dist/antigravity-plugin/sidecars/resumer/sidecar.json
	cp dist/plugin/sidecar.js dist/antigravity-plugin/sidecars/resumer/sidecar.js
	cp dist/plugin/cli.js dist/antigravity-plugin/cli.js
	chmod +x dist/antigravity-plugin/cli.js
	cp plugin/skills/credit-resumer/SKILL.md dist/antigravity-plugin/skills/credit-resumer/SKILL.md
	@echo "Built Antigravity App Plugin bundle at dist/antigravity-plugin/"

install-app: build-plugin
	@TARGET="$$HOME/.gemini/config/plugins/antigravity-credit-resumer"; \
	mkdir -p "$$TARGET"; \
	rsync -av --delete dist/antigravity-plugin/ "$$TARGET/"; \
	echo "Installed Antigravity App Plugin to $$TARGET"

install-cli: build-plugin
	@mkdir -p "$$HOME/.local/bin"; \
	ln -sf "$$PWD/dist/plugin/cli.js" "$$HOME/.local/bin/agy-resumer"; \
	chmod +x "$$PWD/dist/plugin/cli.js"; \
	echo "Installed agy-resumer CLI symlink at $$HOME/.local/bin/agy-resumer"

package-bundle: package build-plugin
	@VERSION=$$(node -p "require('./package.json').version"); \
	BUNDLE_STAGE="dist/bundle-stage/antigravity-credit-resumer-$$VERSION"; \
	rm -rf dist/bundle-stage "dist/antigravity-credit-resumer-$$VERSION.tar.gz"; \
	mkdir -p "$$BUNDLE_STAGE"; \
	cp "antigravity-credit-resumer-$$VERSION.vsix" "$$BUNDLE_STAGE/"; \
	cp -R dist/antigravity-plugin "$$BUNDLE_STAGE/antigravity-plugin"; \
	tar -czf "dist/antigravity-credit-resumer-$$VERSION.tar.gz" -C dist/bundle-stage "antigravity-credit-resumer-$$VERSION"; \
	rm -rf dist/bundle-stage; \
	echo "Packaged dual-host release bundle: dist/antigravity-credit-resumer-$$VERSION.tar.gz"

install-brew-local: package-bundle
	@VERSION=$$(node -p "require('./package.json').version"); \
	TARBALL="$$PWD/dist/antigravity-credit-resumer-$$VERSION.tar.gz"; \
	SHA=$$(shasum -a 256 "$$TARBALL" | awk '{print $$1}'); \
	TAP_REPO=$$(brew --repository iafilius/tap); \
	FORMULA="$$TAP_REPO/Formula/antigravity-credit-resumer.rb"; \
	node scripts/generate-brew-formula.js "$$VERSION" "file://$$TARBALL" "$$SHA" "$$FORMULA"; \
	HOMEBREW_NO_AUTO_UPDATE=1 brew upgrade iafilius/tap/antigravity-credit-resumer || HOMEBREW_NO_AUTO_UPDATE=1 brew reinstall iafilius/tap/antigravity-credit-resumer; \
	antigravity-credit-resumer install-app

package: build
	npx vsce package --allow-star-activation --no-dependencies

publish:
	@if [ -z "$(TOKEN)" ]; then \
		echo "Error: TOKEN variable is required. Run 'make publish TOKEN=<open_vsx_token>'"; \
		exit 1; \
	fi
	npx vsce package
	npx ovsx publish *.vsix -t $(TOKEN)

validate:
	openspec validate --all

install-ide: package
	@VERSION=$$(node -p "require('./package.json').version"); \
	antigravity-ide --install-extension "antigravity-credit-resumer-$$VERSION.vsix" --force

sync: build
	@echo "=== 1. Preparing publish sub-repo ==="
	@if [ ! -d "publish/.git" ]; then \
		echo "Cloning GitHub sub-repo into publish/..." ; \
		rm -rf publish ; \
		git clone https://github.com/iafilius/antigravity-credit-resumer.git publish ; \
	else \
		echo "Ensuring remote origin is set to GitHub..." ; \
		git -C publish remote set-url origin https://github.com/iafilius/antigravity-credit-resumer.git ; \
	fi
	@echo "=== 2. Syncing clean production files ==="
	@cp .gitignore .vscodeignore package.json package-lock.json tsconfig.json esbuild.js README.md LICENSE CHANGELOG.md Makefile publish/
	@rsync -av --delete --exclude='*.ts.bak' src/ publish/src/
	@rsync -av --delete plugin/ publish/plugin/
	@mkdir -p publish/scripts
	@cp scripts/generate-brew-formula.js scripts/build-docs.sh scripts/verify_architecture_drift.py scripts/generate_status_summary.py publish/scripts/
	@chmod +x publish/scripts/build-docs.sh publish/scripts/verify_architecture_drift.py publish/scripts/generate_status_summary.py
	@rsync -av --delete --exclude='.pdf-assets/' docs/ publish/docs/

	@echo "=== 3. Public airlock privacy hygiene gate ==="
	@./scripts/build-docs.sh check-publish publish

	@echo "=== 4. Sanity verification inside publish/ ==="
	@cd publish && npm run compile
	@echo "Sync and sanity verification complete!"

docs-diagrams:
	@./scripts/build-docs.sh diagrams

docs-pdf:
	@./scripts/build-docs.sh pdf

docs-check:
	@./scripts/build-docs.sh check

docs:
	@./scripts/build-docs.sh all

push-github: sync
	@echo "=== 4. Committing and Pushing to GitHub ==="
	@cd publish && \
		git add . && \
		(git diff-index --quiet HEAD 2>/dev/null || git commit -m "Public release update $$(date +'%Y-%m-%d %H:%M')") && \
		env -u GITHUB_TOKEN git push -u origin main
	@echo "Successfully published to GitHub!"

release-brew: package
	@echo "=== Updating Homebrew Formula & Tap Repository ==="
	@VERSION=$$(node -p "require('./package.json').version"); \
	VSIX_FILE="antigravity-credit-resumer-$$VERSION.vsix"; \
	SHA=$$(shasum -a 256 "$$VSIX_FILE" | awk '{print $$1}'); \
	TAP_DIR="$${TAP_DIR:-../brew_tab}"; \
	if [ -d "$$TAP_DIR" ]; then \
		sed -i '' "s|url \"https://github.com/iafilius/antigravity-credit-resumer/releases/download/.*\"|url \"https://github.com/iafilius/antigravity-credit-resumer/releases/download/v$$VERSION/antigravity-credit-resumer-$$VERSION.vsix\"|g" "$$TAP_DIR/Formula/antigravity-credit-resumer.rb"; \
		sed -i '' "s|sha256 \".*\"|sha256 \"$$SHA\"|g" "$$TAP_DIR/Formula/antigravity-credit-resumer.rb"; \
		git -C "$$TAP_DIR" add Formula/antigravity-credit-resumer.rb; \
		(git -C "$$TAP_DIR" diff --cached --quiet || git -C "$$TAP_DIR" commit -m "chore(brew): update antigravity-credit-resumer formula to v$$VERSION"); \
		env -u GITHUB_TOKEN git -C "$$TAP_DIR" push origin main || true; \
		echo "Homebrew tap updated to v$$VERSION ($$SHA)!"; \
	fi

clean:
	rm -rf dist out node_modules *.vsix publish .vscode-test
	find . -maxdepth 4 -path './.git' -prune -o -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null || true


