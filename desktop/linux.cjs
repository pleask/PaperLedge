'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { homedir } = require('node:os')
const { fileURLToPath } = require('node:url')

const systemFolders = new Set(
  '/home /root /usr /var /etc /proc /dev /sys /tmp /opt /run /mnt /media'.split(' '),
)

// .desktop launchers can pass file URLs or paths. Accept only the same file
// types and capture scheme as the native open-file and open-url handlers.
function launchTargets(args, cwd) {
  const targets = []
  for (const arg of args) {
    if (targets.length >= 20) break
    if (arg.startsWith('-')) continue
    if (/^elvet-paperledge:/i.test(arg)) {
      targets.push({ url: arg })
      continue
    }
    let file = arg
    if (/^file:/i.test(arg)) {
      try {
        file = fileURLToPath(arg)
      } catch {
        continue
      }
    } else if (/^[a-z][a-z\d+.-]*:/i.test(arg)) continue
    if (/\.(pdf|shelfclip)$/i.test(file) && !file.includes('\0'))
      targets.push({ file: path.resolve(cwd, file) })
  }
  return targets
}

function isReader(file) {
  if (!file || !path.isAbsolute(file)) return false
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile() && fs.realpathSync(file) !== fs.realpathSync(process.execPath)
  } catch {
    return false
  }
}

function paperpane() {
  return [
    '/usr/bin/paperpane',
    '/opt/PaperPane/paperpane',
    '/usr/local/bin/paperpane',
    path.join(homedir(), '.local/bin/paperpane'),
  ].find(isReader)
}

async function openReader(choice, file) {
  if (!isReader(choice)) throw Error('Your reader is missing. Choose another in Settings.')
  const child = spawn(choice, [path.resolve(file)], { detached: true, stdio: 'ignore' })
  await once(child, 'spawn')
  child.unref()
}

module.exports = { launchTargets, isReader, paperpane, openReader, systemFolders }
