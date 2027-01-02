import { rankedMatches } from '../desktop/search.cjs'

let catalogue = []
self.onmessage = ({ data: { records, term } }) => {
  if (records) catalogue = records
  else {
    const matches = rankedMatches(catalogue, term)
    self.postMessage({
      term,
      indices: matches.map(({ item }) => item.i),
    })
  }
}
