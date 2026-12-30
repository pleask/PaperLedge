import { packager } from '@electron/packager'
import { cpSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { prepareHelpers, verifyHelper, addNotices } from './codex-runtime.mjs'
import { build } from 'esbuild'

if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw Error('Build on an Apple Silicon Mac.')
const helpers = await prepareHelpers()
const { name, productName, version, description, main, devDependencies } = JSON.parse(
  readFileSync('package.json'),
)
const base = resolve('work/package'),
  app = join(base, 'app')
rmSync(base, { recursive: true, force: true })
mkdirSync(join(app, 'desktop'), { recursive: true })
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify({ name, productName, version, description, main }),
)
cpSync('dist', join(app, 'dist'), { recursive: true, filter: (src) => !src.endsWith('/Safari') })
cpSync('desktop/preload.cjs', join(app, 'desktop/preload.cjs'))
await build({
  entryPoints: ['desktop/main.cjs', 'desktop/zotero-worker.cjs'],
  bundle: true,
  external: ['electron'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outdir: join(app, 'desktop'),
  outExtension: { '.js': '.cjs' },
})
const [out] = await packager({
  dir: app,
  name: productName,
  appBundleId: 'research.elvet.paperledge',
  appCategoryType: 'public.app-category.productivity',
  out: resolve('release', version),
  platform: 'darwin',
  arch: 'arm64',
  darwinDarkModeSupport: true,
  electronVersion: devDependencies.electron,
  overwrite: true,
  icon: resolve('work/Shelf.icns'),
  prune: false,
  asar: true,
  // Verify the cached archive with the checksums shipped in the pinned Electron package.
  download: { checksums: JSON.parse(readFileSync('node_modules/electron/checksums.json', 'utf8')) },
  extendInfo: {
    NSHighResolutionCapable: true,
    CFBundleURLTypes: [
      { CFBundleURLName: 'PaperLedge capture', CFBundleURLSchemes: ['elvet-paperledge'] },
    ],
    CFBundleDocumentTypes: [
      {
        CFBundleTypeName: 'PaperLedge clip',
        CFBundleTypeRole: 'Viewer',
        LSHandlerRank: 'Owner',
        LSItemContentTypes: ['research.elvet.paperledge.clip'],
      },
    ],
    UTExportedTypeDeclarations: [
      {
        UTTypeIdentifier: 'research.elvet.paperledge.clip',
        UTTypeDescription: 'PaperLedge clip',
        UTTypeConformsTo: ['public.data'],
        UTTypeTagSpecification: { 'public.filename-extension': ['shelfclip'] },
      },
    ],
    NSHumanReadableCopyright: 'PaperLedge · Local Mac build',
  },
})
const bundle = join(out, productName + '.app'),
  contents = join(bundle, 'Contents'),
  bin = join(contents, 'Helpers')
addNotices(contents)
for (const dep of [
  '@fontsource-variable/inter',
  '@fontsource-variable/newsreader',
  'react',
  'react-dom',
  'scheduler',
  'lucide-react',
  'yaml',
  'parse5',
  'entities',
  'marked',
]) {
  cpSync(
    'node_modules/' + dep + '/LICENSE',
    join(contents, 'Resources/Licences', dep.replace('/', '-') + '.txt'),
  )
}
cpSync('dist/Safari', join(contents, 'Resources/Safari'), { recursive: true })
const sign = (...args) => execFileSync('codesign', args, { stdio: 'inherit' })
mkdirSync(bin, { recursive: true })
cpSync('work/ShelfText', join(bin, 'ShelfText'))
sign('--force', '--deep', '--sign', '-', bundle)
for (const helper of helpers) cpSync('work/codex-runtime/' + helper, join(bin, helper))
const extension = join(contents, 'PlugIns', 'ShelfClipper.appex')
mkdirSync(join(extension, 'Contents/MacOS'), { recursive: true })
cpSync('tools/Extension.plist', join(extension, 'Contents/Info.plist'))
cpSync('work/ShelfClipper', join(extension, 'Contents/MacOS/ShelfClipper'))
cpSync('dist/Safari', join(extension, 'Contents/Resources'), { recursive: true })
sign('--force', '--sign', '-', '--entitlements', 'tools/Sandbox.plist', extension)
sign('--force', '--sign', '-', bundle)
for (const helper of helpers) await verifyHelper(join(bin, helper))
sign('--verify', '--deep', '--strict', bundle)
console.log('Verified', bundle)
