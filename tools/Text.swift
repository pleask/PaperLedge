import Foundation
import PDFKit

// Short-lived process. PDF text is returned only to the parent over a pipe.
guard CommandLine.arguments.count == 3, let limit = Int(CommandLine.arguments[2]),
      let pdf = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])),
      !pdf.isLocked else { exit(1) }
let attrs = pdf.documentAttributes ?? [:]
let title = attrs[PDFDocumentAttribute.titleAttribute] as? String ?? ""
let author = attrs[PDFDocumentAttribute.authorAttribute] as? String ?? ""
var pages: [String] = []
var budget = 1500000
for i in 0..<min(limit, pdf.pageCount) {
    if budget <= 0 { break }
    autoreleasepool {
        let page = String((pdf.page(at:i)?.string ?? "").prefix(min(budget,30000)))
        budget -= page.count
        pages.append(page)
    }
}
// For imports only, include the geometry of the opening lines. A filename
// isn't reliable metadata. A distinct heading above the byline often is.
var opening: [[String: Any]] = []
if limit <= 2, let first = pdf.page(at: 0) {
    let box=first.bounds(for:.cropBox)
    if box.height>0, box.width>0, let lines=first.selection(for:box)?.selectionsByLine() {
        for line in lines.prefix(48) {
            let r=line.bounds(for:first)
            if r.isEmpty || !r.height.isFinite || !r.maxY.isFinite || r.height>box.height/10 { continue }
            let words=String((line.string ?? "").prefix(300)).trimmingCharacters(in:.whitespacesAndNewlines)
            if !words.isEmpty {
                opening.append(["text": words, "height": r.height, "top":(box.maxY-r.maxY)/box.height])
            }
        }
    }
}
let data = try JSONSerialization.data(withJSONObject:["title":title,"author":author,"pages":pages,"count":pdf.pageCount,"opening":opening])
FileHandle.standardOutput.write(data)
