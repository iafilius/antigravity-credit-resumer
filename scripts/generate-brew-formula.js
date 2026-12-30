#!/usr/bin/env node
const fs = require('fs');

const [, , version, url, sha256, outPath] = process.argv;
if (!version || !url || !sha256 || !outPath) {
  console.error('Usage: generate-brew-formula.js <version> <url> <sha256> <outPath>');
  process.exit(1);
}

const formula = `class AntigravityCreditResumer < Formula
  desc "Auto-resumes Antigravity AI Cascades on credit refill (Antigravity IDE + Antigravity App)"
  homepage "https://github.com/iafilius/antigravity-credit-resumer"
  url "${url}"
  sha256 "${sha256}"
  version "${version}"
  license "MIT"

  def install
    pkgshare.install "antigravity-credit-resumer-#{version}.vsix"
    pkgshare.install "antigravity-plugin"

    (bin/"agy-resumer").write <<~EOS
      #!/usr/bin/env bash
      exec node "#{opt_pkgshare}/antigravity-plugin/cli.js" "$@"
    EOS
    chmod 0755, bin/"agy-resumer"

    (bin/"antigravity-credit-resumer").write <<~EOS
      #!/usr/bin/env bash
      VSIX_PATH="#{opt_pkgshare}/antigravity-credit-resumer-#{version}.vsix"
      PLUGIN_SRC="#{opt_pkgshare}/antigravity-plugin"
      PLUGIN_DST="$HOME/.gemini/config/plugins/antigravity-credit-resumer"

      install_ide() {
        if command -v antigravity-ide >/dev/null 2>&1; then
          echo "Installing extension v#{version} into Antigravity IDE..."
          antigravity-ide --install-extension "$VSIX_PATH" --force
        fi
        if command -v code >/dev/null 2>&1; then
          echo "Installing extension v#{version} into VS Code..."
          code --install-extension "$VSIX_PATH" --force
        fi
      }

      install_app() {
        echo "Installing native Antigravity App Plugin v#{version} into $PLUGIN_DST..."
        mkdir -p "$PLUGIN_DST"
        rsync -a --delete "$PLUGIN_SRC/" "$PLUGIN_DST/"
      }

      case "$1" in
        install)
          install_ide
          install_app
          ;;
        install-ide)
          install_ide
          ;;
        install-app)
          install_app
          ;;
        status)
          shift
          exec node "$PLUGIN_SRC/cli.js" status "$@"
          ;;
        path)
          echo "$VSIX_PATH"
          ;;
        plugin-path)
          echo "$PLUGIN_SRC"
          ;;
        version|--version|-v)
          echo "antigravity-credit-resumer v#{version}"
          ;;
        *)
          echo "Antigravity Credit Resumer v#{version}"
          echo "VSIX Package:   $VSIX_PATH"
          echo "App Plugin Dir: $PLUGIN_SRC"
          echo ""
          echo "Usage:"
          echo "  antigravity-credit-resumer install       Install into both Antigravity IDE and Antigravity App"
          echo "  antigravity-credit-resumer install-ide   Install .vsix into Antigravity IDE / VS Code"
          echo "  antigravity-credit-resumer install-app   Install native plugin into Antigravity App"
          echo "  antigravity-credit-resumer status        Show live Antigravity App quota & queue status"
          echo "  antigravity-credit-resumer path          Print path to packaged .vsix"
          echo "  antigravity-credit-resumer plugin-path   Print path to packaged App plugin"
          echo "  antigravity-credit-resumer version       Print version"
          ;;
      esac
    EOS
    chmod 0755, bin/"antigravity-credit-resumer"
  end

  def post_install
    if which("antigravity-ide")
      begin
        system "antigravity-ide", "--install-extension", "#{opt_pkgshare}/antigravity-credit-resumer-#{version}.vsix", "--force"
      rescue
        nil
      end
    end
    if which("code")
      begin
        system "code", "--install-extension", "#{opt_pkgshare}/antigravity-credit-resumer-#{version}.vsix", "--force"
      rescue
        nil
      end
    end
    gemini_dir = File.expand_path("~/.gemini")
    if Dir.exist?(gemini_dir)
      plugin_dst = File.join(gemini_dir, "config", "plugins", "antigravity-credit-resumer")
      begin
        FileUtils.mkdir_p(plugin_dst)
        system "rsync", "-a", "--delete", "#{opt_pkgshare}/antigravity-plugin/", "#{plugin_dst}/"
      rescue
        nil
      end
    end
  end

  test do
    assert_match "antigravity-credit-resumer v#{version}", shell_output("#{bin}/antigravity-credit-resumer version")
    assert_path_exists pkgshare/"antigravity-credit-resumer-#{version}.vsix"
    assert_path_exists pkgshare/"antigravity-plugin/plugin.json"
    assert_path_exists pkgshare/"antigravity-plugin/sidecars/resumer/sidecar.js"
  end
end
`;

fs.writeFileSync(outPath, formula, 'utf8');
console.log(`Generated Homebrew formula for v${version} at ${outPath}`);
