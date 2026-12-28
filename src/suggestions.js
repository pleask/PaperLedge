import { rankedMatches } from '../desktop/search.cjs'

let catalogue = []
self.onmessage = ({ data: { records, term } }) => {
  if (records) catalogue = records
  else {
    const matches = rankedMatches(catalogue, term)
    self.postMessage({
      term,
      confident: matches.some((m) => m.confident),
      indices: matches.slice(0, 5).map(({ item }) => item.i),
    })
  }
}
