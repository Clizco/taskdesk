import XCTest
@testable import Taskdesk

/// Location sharing: every case of web/location.cases.json, the same cases web/location.test.ts and the Android app's
/// LocationRulesTest run.
final class LocationRulesTests: XCTestCase {
    struct Cases: Decodable {
        var modes: [Value]
        var precisions: [Value]
        var coarsen: [Coarsen]
        var shouldSend: [Send]
        var ageText: [Age]
        var withinAllowed: [Within]
        struct Within: Decodable { var name: String; var allowed: LocationSetting?; var server: LocationSetting; var want: Bool }
        struct Value: Decodable { var value: String?; var want: String }
        struct Coarsen: Decodable { var name: String; var precision: String; var fix: LocationFix; var want: LocationFix }
        struct Point: Decodable { var lat: Double; var lon: Double; var at: Double }
        struct Send: Decodable { var name: String; var mode: String; var precision: String; var background: Bool; var last: Point?; var next: Point; var want: Bool }
        struct Age: Decodable { var ms: Double; var want: String }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: LocationRulesTests.self).url(forResource: "location.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testModes() throws {
        let c = try cases()
        XCTAssertGreaterThanOrEqual(c.modes.count, 5)
        for m in c.modes { XCTAssertEqual(LocationRules.shareMode(m.value), m.want, m.value ?? "null") }
        for p in c.precisions { XCTAssertEqual(LocationRules.precision(p.value), p.want, p.value ?? "null") }
    }

    func testCoarsen() throws {
        let list = try cases().coarsen
        XCTAssertGreaterThanOrEqual(list.count, 8)
        for c in list {
            let got = LocationRules.coarsen(c.fix, c.precision)
            XCTAssertEqual(got, c.want, c.name)
            XCTAssertFalse(got.lat.sign == .minus && got.lat == 0, c.name)
            XCTAssertFalse(got.lon.sign == .minus && got.lon == 0, c.name)
        }
    }

    func testShouldSend() throws {
        let list = try cases().shouldSend
        XCTAssertGreaterThanOrEqual(list.count, 10)
        for c in list {
            let last = c.last.map { LocationRules.Point(lat: $0.lat, lon: $0.lon, at: $0.at) }
            let next = LocationRules.Point(lat: c.next.lat, lon: c.next.lon, at: c.next.at)
            XCTAssertEqual(LocationRules.shouldSend(mode: c.mode, precision: c.precision, background: c.background, last: last, next: next), c.want, c.name)
        }
    }

    func testAgeText() throws {
        let list = try cases().ageText
        XCTAssertGreaterThanOrEqual(list.count, 10)
        for c in list { XCTAssertEqual(LocationRules.ageText(c.ms), c.want, "\(c.ms)") }
    }

    func testWithinAllowed() throws {
        let list = try cases().withinAllowed
        XCTAssertGreaterThanOrEqual(list.count, 5)
        for c in list {
            XCTAssertEqual(LocationRules.withinAllowed(c.allowed, c.server), c.want, c.name)
            // What the phone then runs (LocationShare.clamp) never shares more than allowed, and equals the server's
            // setting when that is within it.
            let ran = LocationShare.clamp(c.allowed, c.server)
            XCTAssertTrue(LocationRules.withinAllowed(c.allowed, ran), c.name)
            if c.want, LocationRules.shareMode(c.server.mode) != "off" { XCTAssertEqual(ran, c.server, c.name) }
        }
    }
}
