import CoreGraphics
import UIKit

struct Match {
  /// Centre of the place, in points.
  let x: Int
  let y: Int
  /// Normalised cross-correlation there (1 = identical up to brightness and contrast).
  let score: Double
}

/// A grey picture, one byte per pixel, rows from the top.
struct Grey {
  let width: Int
  let height: Int
  var pixels: [UInt8]

  init(width: Int, height: Int, pixels: [UInt8]) {
    self.width = width
    self.height = height
    self.pixels = pixels
  }

  /// How the device's portrait framebuffer is turned to stand the app upright (a quarter is counter-clockwise).
  enum Turn { case none, quarter, half, threeQuarters }

  /// Draws the image into `width`×`height`, turned as the app sits on the screen.
  init(image: CGImage, width: Int, height: Int, turn: Turn = .none) {
    self.width = width
    self.height = height
    var pixels = [UInt8](repeating: 0, count: width * height)
    pixels.withUnsafeMutableBytes { buffer in
      let context = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                              space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
      context.interpolationQuality = .medium
      let (w, h) = (CGFloat(width), CGFloat(height))
      switch turn {
      case .none:
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
      case .quarter:
        context.translateBy(x: w, y: 0)
        context.rotate(by: .pi / 2)
        context.draw(image, in: CGRect(x: 0, y: 0, width: h, height: w))
      case .half:
        context.translateBy(x: w, y: h)
        context.rotate(by: .pi)
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
      case .threeQuarters:
        context.translateBy(x: 0, y: h)
        context.rotate(by: -.pi / 2)
        context.draw(image, in: CGRect(x: 0, y: 0, width: h, height: w))
      }
    }
    self.pixels = pixels
  }

  init?(png: Data) {
    guard let image = UIImage(data: png)?.cgImage else { return nil }
    self.init(image: image, width: image.width, height: image.height)
  }

  func png() -> Data {
    let provider = CGDataProvider(data: Data(pixels) as CFData)!
    let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: width,
                        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    return UIImage(cgImage: image).pngData()!
  }

  func crop(_ box: CGRect) -> Grey {
    let x0 = max(0, min(width - 1, Int(box.minX.rounded()))), y0 = max(0, min(height - 1, Int(box.minY.rounded())))
    let x1 = max(x0 + 1, min(width, Int(box.maxX.rounded()))), y1 = max(y0 + 1, min(height, Int(box.maxY.rounded())))
    var out = [UInt8](); out.reserveCapacity((x1 - x0) * (y1 - y0))
    for y in y0..<y1 { out.append(contentsOf: pixels[(y * width + x0)..<(y * width + x1)]) }
    return Grey(width: x1 - x0, height: y1 - y0, pixels: out)
  }

  func resized(width: Int, height: Int) -> Grey {
    let provider = CGDataProvider(data: Data(pixels) as CFData)!
    let image = CGImage(width: self.width, height: self.height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: self.width,
                        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                        provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)!
    return Grey(image: image, width: max(1, width), height: max(1, height), turn: .none)
  }

  /// Edge strength (Sobel), so a shape matches whether it is dark on light or light on dark.
  func edges() -> Grey {
    var out = [UInt8](repeating: 0, count: width * height)
    guard width > 2, height > 2 else { return Grey(width: width, height: height, pixels: out) }
    pixels.withUnsafeBufferPointer { p in
      for y in 1..<(height - 1) {
        for x in 1..<(width - 1) {
          let i = y * width + x
          let a = Int(p[i - width - 1]), b = Int(p[i - width]), c = Int(p[i - width + 1])
          let d = Int(p[i - 1]), f = Int(p[i + 1])
          let g = Int(p[i + width - 1]), h = Int(p[i + width]), k = Int(p[i + width + 1])
          let gx = (c + 2 * f + k) - (a + 2 * d + g)
          let gy = (g + 2 * h + k) - (a + 2 * b + c)
          out[i] = UInt8(min(255, (abs(gx) + abs(gy)) / 4))
        }
      }
    }
    return Grey(width: width, height: height, pixels: out)
  }

  /// Box average by an integer factor.
  func shrunk(by factor: Int) -> Grey {
    let w = width / factor, h = height / factor
    var out = [UInt8](repeating: 0, count: w * h)
    pixels.withUnsafeBufferPointer { source in
      for y in 0..<h {
        for x in 0..<w {
          var sum = 0
          for dy in 0..<factor { for dx in 0..<factor { sum += Int(source[(y * factor + dy) * width + x * factor + dx]) } }
          out[y * w + x] = UInt8(sum / (factor * factor))
        }
      }
    }
    return Grey(width: w, height: h, pixels: out)
  }

  /// The same shape with this shorter side, as the keyframe tool compares recordings.
  func thumbnail(shortSide: Int) -> Grey {
    let scale = Double(shortSide) / Double(min(width, height))
    return resized(width: Int((Double(width) * scale).rounded()), height: Int((Double(height) * scale).rounded()))
  }

  /// Mean absolute difference from 0 to 1 (keyframes.ts frameDistance).
  func distance(to other: Grey) -> Double {
    guard other.width == width, other.height == height else { return 1 }
    var sum = 0
    for i in 0..<pixels.count { sum += abs(Int(pixels[i]) - Int(other.pixels[i])) }
    return Double(sum) / Double(pixels.count * 255)
  }

  /// Normalised cross-correlation of `template` at every top-left position in `xs`×`ys`.
  private func scores(_ template: Grey, xs: ClosedRange<Int>, ys: ClosedRange<Int>) -> [(x: Int, y: Int, score: Double)] {
    let n = Double(template.width * template.height)
    let mean = template.pixels.reduce(0.0) { $0 + Double($1) } / n
    let centred = template.pixels.map { Double($0) - mean }
    let norm = sqrt(centred.reduce(0) { $0 + $1 * $1 })
    guard norm > 1e-6 else { return [] }
    var out: [(x: Int, y: Int, score: Double)] = []
    pixels.withUnsafeBufferPointer { image in
      centred.withUnsafeBufferPointer { t in
        for y in ys {
          for x in xs {
            var sum = 0.0, sumSquares = 0.0, cross = 0.0
            for ty in 0..<template.height {
              let row = (y + ty) * width + x, trow = ty * template.width
              for tx in 0..<template.width {
                let value = Double(image[row + tx])
                sum += value
                sumSquares += value * value
                cross += value * t[trow + tx]
              }
            }
            let variance = sumSquares - sum * sum / n
            out.append((x, y, variance > 1e-6 ? cross / (sqrt(variance) * norm) : 0))
          }
        }
      }
    }
    return out
  }

  /// The best places for `template` that do not overlap one another, best first: a coarse search over the
  /// whole picture, then a fine search around the best few. The caller decides whether the first is clear.
  func matches(_ template: Grey, count: Int = 3) -> [Match] {
    guard template.width < width, template.height < height else { return [] }
    let factor = max(1, min(template.width, template.height) / 12)
    let small = shrunk(by: factor), smallTemplate = template.shrunk(by: factor)
    guard smallTemplate.width >= 4, smallTemplate.height >= 4 else { return [] }
    let coarse = small.scores(smallTemplate, xs: 0...(small.width - smallTemplate.width), ys: 0...(small.height - smallTemplate.height))
      .sorted { $0.score > $1.score }
    let apart = { (a: (x: Int, y: Int), b: (x: Int, y: Int), unit: Int) in
      abs(a.x - b.x) * unit >= template.width / 2 || abs(a.y - b.y) * unit >= template.height / 2
    }
    // Twice as many coarse candidates as asked, since refining can merge neighbours.
    var picks: [(x: Int, y: Int, score: Double)] = []
    for candidate in coarse where picks.count < count * 2 {
      if picks.allSatisfy({ apart(($0.x, $0.y), (candidate.x, candidate.y), factor) }) { picks.append(candidate) }
    }
    var refined: [(x: Int, y: Int, score: Double)] = []
    for pick in picks {
      let cx = pick.x * factor, cy = pick.y * factor
      let xs = max(0, cx - factor)...min(width - template.width, cx + factor)
      let ys = max(0, cy - factor)...min(height - template.height, cy + factor)
      if let best = scores(template, xs: xs, ys: ys).max(by: { $0.score < $1.score }) { refined.append(best) }
    }
    refined.sort { $0.score > $1.score }
    var kept: [(x: Int, y: Int, score: Double)] = []
    for place in refined where kept.count < count {
      if kept.allSatisfy({ apart(($0.x, $0.y), (place.x, place.y), 1) }) { kept.append(place) }
    }
    return kept.map { Match(x: $0.x + template.width / 2, y: $0.y + template.height / 2, score: $0.score) }
  }
}
