import { packager } from '@electron/packager'
import { cpSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { prepareHelpers, verifyHelper, addNotices } from './codex-runtime.mjs'
import { build } from 'esbuild'
import { makeDeb } from './debian.mjs'

const linux = process.platform === 'linux'
const helpers = await prepareHelpers()
const { name, productName, desktopName, version, description, main, devDependencies } = JSON.parse(
  readFileSync('package.json'),
)
const base = resolve('work/package'),
  app = join(base, 'app')
rmSync(base, { recursive: true, force: true })
mkdirSync(join(app, 'desktop'), { recursive: true })
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify({ name, productName, desktopName, version, description, main }),
)
cpSync('dist', join(app, 'dist'), {
  recursive: true,
  filter: (src) => !['Safari', 'Chrome'].includes(src.split('/').pop()),
})
cpSync('desktop/preload.cjs', join(app, 'desktop/preload.cjs'))
await build({
  entryPoints: ['desktop/main.cjs', 'desktop/zotero-worker.cjs', 'desktop/full-text-worker.cjs'],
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
  platform: process.platform,
  arch: process.arch,
  // Verify the cached archive with the checksums shipped in the pinned Electron package.
  download: { checksums: JSON.parse(readFileSync('node_modules/electron/checksums.json')) },
  electronVersion: devDependencies.electron,
  overwrite: true,
  prune: false,
  asar: true,
  ...(linux
    ? { executableName: name }
    : {
        darwinDarkModeSupport: true,
        icon: resolve('work/Shelf.icns'),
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
      }),
})
const bundle = join(out, productName + '.app'),
  contents = linux ? out : join(bundle, 'Contents'),
  resources = join(contents, linux ? 'resources' : 'Resources'),
  bin = join(linux ? resources : contents, 'Helpers')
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
  cpSync('node_modules/' + dep + '/LICENSE', join(resources, 'Licences', dep.replace('/', '-') + '.txt'))
}
cpSync('dist/Chrome', join(resources, 'Chrome'), { recursive: true })
mkdirSync(bin, { recursive: true })
const sign = (...args) => execFileSync('codesign', args, { stdio: 'inherit' })
if (!linux) {
  cpSync('dist/Safari', join(resources, 'Safari'), { recursive: true })
  cpSync('work/ShelfText', join(bin, 'ShelfText'))
  sign('--force', '--deep', '--sign', '-', bundle)
}
for (const helper of helpers) cpSync('work/codex-runtime/' + helper, join(bin, helper))
if (!linux) {
  const extension = join(contents, 'PlugIns', 'ShelfClipper.appex')
  mkdirSync(join(extension, 'Contents/MacOS'), { recursive: true })
  cpSync('tools/Extension.plist', join(extension, 'Contents/Info.plist'))
  cpSync('work/ShelfClipper', join(extension, 'Contents/MacOS/ShelfClipper'))
  cpSync('dist/Safari', join(extension, 'Contents/Resources'), { recursive: true })
  sign('--force', '--sign', '-', '--entitlements', 'tools/Sandbox.plist', extension)
  sign('--force', '--sign', '-', bundle)
}
for (const helper of helpers) await verifyHelper(join(bin, helper))
if (linux) {
  const deb = makeDeb({
    name,
    productName,
    description,
    version,
    out,
    icon: 'dist/paperledge.png',
    dependencies: ['poppler-utils'],
    mimeTypes: ['application/x-paperledge-clip', 'x-scheme-handler/elvet-paperledge'],
    mimeXml: `<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-paperledge-clip">
    <comment>PaperLedge clip</comment>
    <glob pattern="*.shelfclip"/>
    <icon name="paperledge"/>
  </mime-type>
</mime-info>
`,
  })
  console.log('Built', deb)
} else {
  sign('--verify', '--deep', '--strict', bundle)
  console.log('Verified', bundle)
}
