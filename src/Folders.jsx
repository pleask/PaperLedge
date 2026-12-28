import React, { useState } from 'react'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'

export function Folders({ folders, current, choose }) {
  const [closed, setClosed] = useState(new Set())
  const [hidden, setHidden] = useState(false)
  function branch(node, depth) {
    const expanded = !closed.has(node.path)
    const hasChildren = node.children.size > 0
    const active = current === node.path
    const selected = active || current.startsWith(node.path + '/')
    const Icon = selected || (hasChildren && expanded) ? FolderOpen : Folder
    function toggle() {
      const next = new Set(closed)
      if (expanded) next.add(node.path)
      else next.delete(node.path)
      setClosed(next)
    }
    return (
      <li key={node.path}>
        <div
          className={'folder-line' + (active ? ' selected' : '')}
          style={{ paddingLeft: Math.min(depth, 4) * 13 }}
        >
          {hasChildren ? (
            <button
              className="disclose"
              aria-label={(expanded ? 'Collapse ' : 'Expand ') + node.name}
              aria-expanded={expanded}
              onClick={toggle}
            >
              <ChevronRight />
            </button>
          ) : (
            <span className="branch-gap" />
          )}
          <button
            className="nav-item folder-choice"
            aria-pressed={active}
            title={node.path.split('/').join('  ›  ')}
            onClick={() => choose(node.path)}
          >
            <Icon />
            <span>{node.name}</span>
            <small>{node.ids.size}</small>
          </button>
        </div>
        {expanded && hasChildren && <ul>{sorted(node.children, depth + 1)}</ul>}
      </li>
    )
  }
  const sorted = (children, depth) =>
    [...children.values()]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((node) => branch(node, depth))
  if (!folders.size) return null
  return (
    <div className="group folders">
      <button className="heading" onClick={() => setHidden(!hidden)} aria-expanded={!hidden}>
        Folders
        <ChevronRight />
      </button>
      {!hidden && <ul>{sorted(folders, 0)}</ul>}
    </div>
  )
}
