// Reads the pictures that UTM's QEMU draws with the Mac's graphics chip, and makes a video of them. They are in memory
// that QEMU shares with every program, as UTM's own window needs it: no window has to be there, and no permission.
//
//   screen list                 the ones there are, as JSON
//   screen match PICTURE ID...  how much each is like a screenshot, as JSON
//   screen video ID RATE FPS    H.264 of one. On its input: `hold`, `go`, `key`, `rate BITS`, `fps COUNT`
import CoreGraphics
import CoreVideo
import Foundation
import IOSurface
import ImageIO
import VideoToolbox

/// The kinds of `UNIT` in messages.ts.
enum Kind: UInt8 { case description = 3, key = 4, delta = 5 }
/// The one that was watched is there no more: the machine is off, or has a screen of another size.
let GONE: Int32 = 3
/// macOS gives small numbers, and takes them again.
let MOST: IOSurfaceID = 65_536

func fail(_ why: String) -> Never {
    try? FileHandle.standardError.write(contentsOf: Data("\(why)\n".utf8))
    exit(1)
}
/// Whoever asked may be gone. The older `write` would end this with a crash report then.
func give(_ told: Any) {
    try? FileHandle.standardOutput.write(contentsOf: JSONSerialization.data(withJSONObject: told))
}
func nameOf(_ surface: IOSurfaceRef) -> String {
    IOSurfaceCopyValue(surface, "IOSurfaceName" as CFString) as? String ?? ""
}
func isScreen(_ surface: IOSurfaceRef) -> Bool {
    let format = IOSurfaceGetPixelFormat(surface)
    return nameOf(surface).lowercased().hasPrefix("qemu") && IOSurfaceGetWidth(surface) >= 320
        && (format == kCVPixelFormatType_32BGRA || format == kCVPixelFormatType_32RGBA)
}

func list() {
    give((1...MOST).compactMap { id -> [String: Any]? in
        guard let one = IOSurfaceLookup(id), isScreen(one) else { return nil }
        return ["id": id, "width": IOSurfaceGetWidth(one), "height": IOSurfaceGetHeight(one)]
    })
}

/// How well light and dark go together in both, up to 1: UTM gives its picture in other colors than the machine has.
/// Nothing for one that is gone or has another size.
func match(_ path: String, _ ids: [IOSurfaceID]) {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { fail("There is no picture") }
    let (width, height) = (image.width, image.height)
    var wanted = [UInt8](repeating: 0, count: width * height * 4)
    let drawing = CGContext(
        data: &wanted, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: image.colorSpace ?? CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    guard let drawing else { fail("The picture cannot be read") }
    drawing.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    give(ids.compactMap { id -> [String: Any]? in
        guard let one = IOSurfaceLookup(id), IOSurfaceGetWidth(one) == width, IOSurfaceGetHeight(one) == height
        else { return nil }
        IOSurfaceLock(one, .readOnly, nil)
        defer { IOSurfaceUnlock(one, .readOnly, nil) }
        let there = IOSurfaceGetBaseAddress(one).assumingMemoryBound(to: UInt8.self)
        let row = IOSurfaceGetBytesPerRow(one)
        let isTurned = IOSurfaceGetPixelFormat(one) == kCVPixelFormatType_32RGBA
        // The sums of both, of their squares, and of their products.
        var (count, a, b, aa, bb, ab) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
        for y in stride(from: 0, to: height, by: 3) {
            for x in stride(from: 0, to: width, by: 3) {
                for part in 0..<3 {
                    let one = Double(wanted[(y * width + x) * 4 + part])
                    let other = Double(there[y * row + x * 4 + (isTurned ? 2 - part : part)])
                    (count, a, b) = (count + 1, a + one, b + other)
                    (aa, bb, ab) = (aa + one * one, bb + other * other, ab + one * other)
                }
            }
        }
        let (ofOne, ofOther) = (aa / count - a / count * a / count, bb / count - b / count * b / count)
        // Of one color only, such as black while it starts.
        if ofOne < 1 || ofOther < 1 { return ["id": id, "like": ofOne < 1 && ofOther < 1 ? 1 : 0] }
        return ["id": id, "like": (ab / count - a / count * b / count) / (ofOne * ofOther).squareRoot()]
    })
}

final class Video {
    let id: IOSurfaceID
    var surface: IOSurfaceRef?
    var pixels: CVPixelBuffer?
    let (width, height): (Int, Int)
    let encoder: VTCompressionSession
    let lock = NSLock()
    var isHeld = false
    var wantsKey = true
    var apart: Double
    var description = Data()
    /// While the encoder has as many as these, it is not given more.
    var inside = 0

    init(_ id: IOSurfaceID, rate: Int, fps: Double) {
        guard let surface = IOSurfaceLookup(id) else { exit(GONE) }
        self.id = id
        (width, height) = (IOSurfaceGetWidth(surface), IOSurfaceGetHeight(surface))
        apart = 1 / fps
        var made: VTCompressionSession?
        let quick = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
        for specification in [quick, nil] where made == nil {
            VTCompressionSessionCreate(
                allocator: nil, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264,
                encoderSpecification: specification, imageBufferAttributes: nil, compressedDataAllocator: nil,
                outputCallback: nil, refcon: nil, compressionSessionOut: &made)
        }
        guard let made else { fail("This Mac cannot make a video of \(width) by \(height)") }
        encoder = made
        set(kVTCompressionPropertyKey_RealTime, true)
        set(kVTCompressionPropertyKey_AllowFrameReordering, false)
        set(kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel)
        set(kVTCompressionPropertyKey_ExpectedFrameRate, fps)
        // One is asked for where it is needed.
        set(kVTCompressionPropertyKey_MaxKeyFrameInterval, 1_000_000)
        set(kVTCompressionPropertyKey_ColorPrimaries, kCVImageBufferColorPrimaries_ITU_R_709_2)
        set(kVTCompressionPropertyKey_TransferFunction, kCVImageBufferTransferFunction_ITU_R_709_2)
        set(kVTCompressionPropertyKey_YCbCrMatrix, kCVImageBufferYCbCrMatrix_ITU_R_709_2)
        set(kVTCompressionPropertyKey_AverageBitRate, rate)
        hold(surface)
    }

    func set(_ key: CFString, _ value: Any) { VTSessionSetProperty(encoder, key: key, value: value as CFTypeRef) }

    func hold(_ one: IOSurfaceRef) {
        surface = one
        var made: Unmanaged<CVPixelBuffer>?
        CVPixelBufferCreateWithIOSurface(nil, one, nil, &made)
        pixels = made?.takeRetainedValue()
        guard pixels != nil else { exit(GONE) }
    }

    /// It stays for as long as somebody has it. So it is let go for a moment, to see whether QEMU still has it.
    func checkIsThere() {
        lock.lock()
        let isBusy = inside > 0
        lock.unlock()
        if isBusy { return }
        (surface, pixels) = (nil, nil)
        guard let one = IOSurfaceLookup(id), isScreen(one), IOSurfaceGetWidth(one) == width,
            IOSurfaceGetHeight(one) == height
        else { exit(GONE) }
        hold(one)
    }

    func write(_ kind: Kind, _ data: Data) {
        var head = UInt32(data.count + 1).bigEndian
        var unit = Data(bytes: &head, count: 4)
        unit.append(kind.rawValue)
        unit.append(data)
        unit.withUnsafeBytes { all in
            var at = 0
            while at < all.count {
                let wrote = Darwin.write(1, all.baseAddress! + at, all.count - at)
                // Nobody reads it any more.
                if wrote <= 0 { exit(0) }
                at += wrote
            }
        }
    }

    func took(_ status: OSStatus, _ sample: CMSampleBuffer?) {
        lock.lock()
        defer { lock.unlock() }
        inside -= 1
        guard status == noErr, let sample, let block = CMSampleBufferGetDataBuffer(sample) else { return }
        let more = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
        let isKey = !(more?.first?[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
        if isKey, let format = CMSampleBufferGetFormatDescription(sample),
            let atoms = CMFormatDescriptionGetExtension(
                format, extensionKey: kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms) as? [String: Any],
            let avcc = atoms["avcC"] as? Data, avcc != description
        {
            description = avcc
            write(.description, avcc)
        }
        var data = Data(count: CMBlockBufferGetDataLength(block))
        let count = data.count
        _ = data.withUnsafeMutableBytes {
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: count, destination: $0.baseAddress!)
        }
        write(isKey ? .key : .delta, data)
    }

    func encode(at time: Double) {
        guard let pixels else { return }
        lock.lock()
        let options = wantsKey ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil
        wantsKey = false
        inside += 1
        lock.unlock()
        let status = VTCompressionSessionEncodeFrame(
            encoder, imageBuffer: pixels, presentationTimeStamp: CMTime(seconds: time, preferredTimescale: 90_000),
            duration: .invalid, frameProperties: options, infoFlagsOut: nil
        ) { [self] status, _, sample in took(status, sample) }
        if status != noErr {
            lock.lock()
            inside -= 1
            lock.unlock()
        }
    }

    func run() -> Never {
        let began = CFAbsoluteTimeGetCurrent()
        var (last, seed) = (-1.0, UInt32(0))
        // When the picture changed last, and when it was looked whether it is still there.
        var (changed, checked) = (0.0, 0.0)
        var isWhole = false
        while true {
            let now = CFAbsoluteTimeGetCurrent() - began
            lock.lock()
            let isReady = !isHeld && inside < 3 && now - last >= apart
            let mustGive = wantsKey
            lock.unlock()
            let next = surface.map(IOSurfaceGetSeed) ?? seed
            if next != seed { changed = now }
            if isReady, next != seed || mustGive {
                (seed, last, isWhole) = (next, now, false)
                encode(at: now)
            } else if isReady, !isWhole, now - changed > 0.12 {
                // QEMU may have been drawing just then, and one that stays is to be as good as it can be.
                (last, isWhole) = (now, true)
                encode(at: now)
            }
            if now - changed > 1, now - checked > 1 {
                checked = now
                checkIsThere()
            }
            // Less often while nothing happens, for it is work too.
            let quiet = now - changed
            usleep(quiet < 2 ? 1000 : quiet < 30 ? 4000 : 8000)
        }
    }

    func hear(_ line: String) {
        let words = line.split(separator: " ")
        lock.lock()
        defer { lock.unlock() }
        switch words.first {
        case "hold": isHeld = true
        case "go": isHeld = false
        case "key": wantsKey = true
        case "rate": if let rate = words.last.flatMap({ Int($0) }) { set(kVTCompressionPropertyKey_AverageBitRate, rate) }
        case "fps": if let fps = words.last.flatMap({ Double($0) }), fps > 0 { apart = 0.93 / fps }
        default: break
        }
    }
}

signal(SIGPIPE, SIG_IGN)
let words = CommandLine.arguments.dropFirst()
switch words.first {
case "list": list()
case "match" where words.count > 2: match(words[2], words.dropFirst(2).compactMap { IOSurfaceID($0) })
case "video" where words.count == 4:
    guard let id = IOSurfaceID(words[2]), let rate = Int(words[3]), let fps = Double(words[4]), fps > 0
    else { fail("video ID RATE FPS") }
    let video = Video(id, rate: rate, fps: fps / 0.93)
    Thread.detachNewThread {
        while let line = readLine() { video.hear(line) }
        // Whoever began this is gone.
        exit(0)
    }
    video.run()
default: fail("list, match or video")
}
