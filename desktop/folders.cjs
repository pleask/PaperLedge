'use strict'
// The final directory contains one Papis record, not a collection. A record
// can also belong to several Zotero collections while existing on disk once.
function paths(relative, imported) {
  const parent = relative.split('/').slice(0, -1).join('/')
  const folders = new Set()
  for (const path of [parent, ...(Array.isArray(imported) ? imported : [])]) {
    if (typeof path !== 'string' || !path || path.length > 4096) continue
    const names = path.split('/')
    if (names.length <= 36 && names.every((name) => name && !name.startsWith('.'))) folders.add(path)
  }
  return [...folders]
}

function tree(items, empty = []) {
  const roots = new Map()
  for (const item of [...items, { folders: empty }]) {
    for (const folder of item.folders || []) {
      let children = roots
      let path = ''
      for (const name of folder.split('/')) {
        path = path ? path + '/' + name : name
        if (!children.has(name)) children.set(name, { name, path, children: new Map(), ids: new Set() })
        const node = children.get(name)
        if (item.id) node.ids.add(item.id)
        children = node.children
      }
    }
  }
  return roots
}
function matchesFolder(item, folder) {
  return !folder || item.folders?.some((p) => p === folder || p.startsWith(folder + '/'))
}
module.exports = { paths, tree, matchesFolder }
