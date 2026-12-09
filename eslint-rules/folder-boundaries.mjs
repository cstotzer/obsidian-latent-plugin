// architecture/folder-boundaries: the folder part of the layer rules of ADR 0001
// (docs/architecture.md, Layers). Package bans (obsidian, Node built-ins, electron, ...) are done
// by @typescript-eslint/no-restricted-imports in eslint.config.mjs.
//
// Each relative import is resolved against the importing file, and both ends are mapped to a
// layer by their path relative to ESLint's cwd (the repo root for `npm run lint` and CI):
//   src/core/**                 -> core
//   src/api/**                  -> api
//   src/ui/**                   -> ui
//   src/adapters/<system>/**    -> adapter <system>
//   src/main.ts                 -> entry (the composition root)
//   packages/obsidian-latent/** -> package (the npm types package)
//   any other path under src/   -> src (only reachable from the package, which may not import it;
//                                  eslint.config.mjs guards that no .ts file but main.ts sits there)
// Forbidden:
//   anything but api and the package itself -> package (ADR 0001's amendment)
//   anything under src/ -> the package's testing entry (packages/obsidian-latent/src/testing/)
//   core    -> api, ui, adapters
//   api     -> ui, adapters
//   ui      -> adapters
//   adapter -> ui, api, any other adapter (also the bare adapters folder)
//   package -> anything under src/
//   everything else -> entry (nothing imports main.ts)
//   src/ui/query-view/ -> anything under src/ or packages/ but its own folder, src/api/contract.ts and
//                         src/ui/search/open-hit.ts (the search panel uses only the public API, ADR 0010)
// Only the target folder matters, so no module resolver is needed.
import path from 'node:path';

function layerOf(file, cwd) {
  const parts = path.relative(cwd, file).split(path.sep);
  // The path as the rule below compares it: forward slashes, without the extension.
  const rel = parts.join('/').replace(/\.[cm]?[jt]sx?$/, '');
  if (parts[0] === 'packages' && parts[1] === 'obsidian-latent') {
    return { layer: 'package', testing: parts[2] === 'src' && parts[3] === 'testing', rel };
  }
  if (parts[0] !== 'src' || parts.length < 2) return null;
  // parts.length 2 covers a folder import such as '../core' (its index file).
  if (['core', 'api', 'ui'].includes(parts[1])) return { layer: parts[1], rel };
  // '../adapters' itself (no system folder) counts as "another adapter" too.
  if (parts[1] === 'adapters') return { layer: 'adapters', system: parts.length >= 3 ? parts[2] : null, rel };
  if (parts.length === 2 && /^main(\.ts)?$/.test(parts[1])) return { layer: 'entry', rel };
  return { layer: 'src', rel };
}

/** The search panel's folder: it may reach only what the public API gives (ADR 0010, decision 7). */
const PANEL = 'src/ui/query-view';
const isPanel = (layer) => layer?.layer === 'ui' && (layer.rel === PANEL || layer.rel.startsWith(`${PANEL}/`));
const PANEL_MAY_IMPORT = ['src/api/contract', 'src/ui/search/open-hit'];
function panelForbidden(to) {
  return !isPanel(to) && !PANEL_MAY_IMPORT.includes(to.rel);
}

function describe(layer) {
  if (layer.layer === 'entry') return 'src/main.ts';
  if (layer.layer === 'package') return 'packages/obsidian-latent/';
  if (layer.layer === 'src') return 'src/';
  if (layer.layer !== 'adapters') return `src/${layer.layer}/`;
  return layer.system ? `src/adapters/${layer.system}/` : 'src/adapters/';
}

function forbidden(from, to) {
  if (!from || !to) return false;
  // Test tools never reach the plugin, not even through src/api/.
  if (to.testing && from.layer !== 'package') return true;
  if (to.layer === 'entry') return from.layer !== 'entry';
  if (from.layer === 'package') return to.layer !== 'package';
  if (to.layer === 'package') return from.layer !== 'api';
  if (from.layer === 'core') return ['api', 'ui', 'adapters'].includes(to.layer);
  if (from.layer === 'api') return to.layer === 'ui' || to.layer === 'adapters';
  if (from.layer === 'ui') return to.layer === 'adapters';
  if (from.layer === 'adapters') {
    return to.layer === 'ui' || to.layer === 'api' || (to.layer === 'adapters' && to.system !== from.system);
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Enforce the ADR 0001 folder dependency rules between core, api, ui, adapters and the types package' },
    schema: [],
    messages: {
      forbidden: "{{from}} must not import from {{to}} ('{{source}}'). See ADR 0001 and docs/architecture.md, Layers.",
      testing:
        "{{from}} must not import the testing entry of packages/obsidian-latent/ ('{{source}}'): it is for callers' tests and never part of the plugin.",
      panel:
        "{{from}} must not import from {{to}} ('{{source}}'): the query view uses only the public API. Import its types from src/api/contract.ts (ADR 0010, decision 7).",
      package: "{{from}} must not import from {{to}} ('{{source}}'): only src/api/ does (ADR 0001's amendment). Reach the API through src/api/.",
    },
  },
  create(context) {
    const cwd = context.cwd;
    const file = context.filename;
    const from = layerOf(file, cwd);
    if (!from) return {};

    function check(node, sourceNode) {
      if (!sourceNode || sourceNode.type !== 'Literal' || typeof sourceNode.value !== 'string') return;
      const source = sourceNode.value;
      if (!source.startsWith('.')) return;
      const to = layerOf(path.resolve(path.dirname(file), source), cwd);
      if (!to) return;
      const data = { from: describe(from), to: describe(to), source };
      if (isPanel(from) && panelForbidden(to)) {
        context.report({ node, messageId: 'panel', data });
      } else if (forbidden(from, to)) {
        context.report({
          node,
          messageId: to.testing ? 'testing' : to.layer === 'package' ? 'package' : 'forbidden',
          data,
        });
      }
    }

    return {
      ImportDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
      TSImportEqualsDeclaration: (node) =>
        node.moduleReference.type === 'TSExternalModuleReference' &&
        check(node, node.moduleReference.expression),
      // import('../ui/x').T: the literal is wrapped in a TSLiteralType in typescript-eslint 8
      // (`argument.literal`).
      TSImportType: (node) => check(node, node.argument?.literal ?? node.argument),
    };
  },
};
