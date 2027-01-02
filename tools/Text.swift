import Foundation
import AppKit
import PDFKit
import Vision

// Short-lived process. PDF text is returned only to the parent over a pipe.
let arguments = CommandLine.arguments
guard [3, 4].contains(arguments.count),
      let pdf = PDFDocument(url: URL(fileURLWithPath: arguments[1])),
      !pdf.isLocked else { exit(1) }
let start = arguments.count == 4 ? (Int(arguments[3]) ?? -1) : 0
guard start >= 0, start < pdf.pageCount else { exit(1) }
// OCR is a separate, explicit operation for one sparse page. Use Vision on
// the Mac and keep both the raster and the recognised text off the PDF.
if arguments[2] == "--ocr" {
    guard let page = pdf.page(at: start) else { exit(1) }
    let box = page.bounds(for: .cropBox)
    guard box.width.isFinite, box.height.isFinite, box.width > 0, box.height > 0 else { exit(1) }
    let scale = 2400 / max(box.width, box.height)
    let size = CGSize(width: box.width * scale, height: box.height * scale)
    guard size.width >= 1, size.height >= 1, size.width.isFinite, size.height.isFinite,
          let image = page.thumbnail(of: size, for: .cropBox)
              .cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(1) }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.automaticallyDetectsLanguage = true
    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        FileHandle.standardOutput.write(Data(lines.joined(separator: "\n").prefix(30000).utf8))
        exit(0)
    } catch { exit(1) }
}
guard let limit = Int(arguments[2]), limit > 0 else { exit(1) }
let attrs = pdf.documentAttributes ?? [:]
let title = attrs[PDFDocumentAttribute.titleAttribute] as? String ?? ""
let author = attrs[PDFDocumentAttribute.authorAttribute] as? String ?? ""
var pages: [String] = []
var budget = 1500000
for i in start..<(start + min(limit, pdf.pageCount - start)) {
    if budget <= 0 { break }
    autoreleasepool {
        let page = String((pdf.page(at:i)?.string ?? "").prefix(min(budget,30000)))
        budget -= page.count
        pages.append(page)
    }
}
// Linked author names may be drawn separately from the label and commas.
// Only restore punctuation that falls inside a gap on the same printed line.
func detachedByline(_ lines: [PDFSelection], on page: PDFPage) -> String? {
    for (label, names) in zip(lines, lines.dropFirst()) {
        guard let prefix = label.string, prefix.utf16.count <= 80,
              prefix.range(of: #"(?i)^\s*authors?\s*:\s*[,;][,;\s]*$"#, options: .regularExpression) != nil,
              let text = names.string, text.utf16.count <= 300,
              label.numberOfTextRanges(on: page) == 1, names.numberOfTextRanges(on: page) == 1 else { continue }
        func bounds(_ line: PDFSelection, _ offset: Int) -> CGRect? {
            let range = line.range(at: 0, on: page)
            guard offset < range.length else { return nil }
            return page.selection(for: NSRange(location: range.location + offset, length: 1))?.bounds(for: page)
        }
        var marks: [(point: CGPoint, value: String)] = []
        for (i, c) in prefix.utf16.enumerated() {
            guard let mark = UnicodeScalar(c), mark == "," || mark == ";" else { continue }
            guard let rect = bounds(label, i), !rect.isEmpty else { return nil }
            marks.append((CGPoint(x: rect.midX, y: rect.midY), String(mark)))
        }
        let result = NSMutableString(string: text)
        for (i, c) in text.utf16.enumerated().reversed() where UnicodeScalar(c) == " " {
            guard let gap = bounds(names, i),
                  let index = marks.firstIndex(where: { gap.contains($0.point) }) else { continue }
            let separator = marks.remove(at: index).value
            result.replaceCharacters(in: NSRange(location: i, length: 1), with: separator + " ")
        }
        if marks.isEmpty { return result.trimmingCharacters(in: .whitespacesAndNewlines) }
    }
    return nil
}

// For imports only, include the geometry of the opening lines. A filename
// isn't reliable metadata. A distinct heading above the byline often is.
var byline: String?
var opening: [[String: Any]] = []
if limit <= 2, start == 0, let first = pdf.page(at: 0) {
    let box=first.bounds(for:.cropBox)
    if box.height>0, box.width>0, let lines=first.selection(for:box)?.selectionsByLine() {
        byline = detachedByline(Array(lines.prefix(20)), on: first)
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
var result: [String: Any] = ["title": title, "author": author, "pages": pages,
                             "count": pdf.pageCount, "opening": opening]
result["byline"] = byline
let data = try JSONSerialization.data(withJSONObject: result)
FileHandle.standardOutput.write(data)
