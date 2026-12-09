import XCTest
@testable import Taskdesk

/// Link lines on cards: every case of web/linkline.cases.json, the same cases web/linkline.test.ts runs for the web.
final class LinkLineTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        var lines: [Lines]
    }
    struct Case: Decodable {
        var name: String
        var src: String
        var url: String?
        var label: String?
    }
    struct Lines: Decodable {
        var name: String
        var md: String
        var urls: [String]
    }

    private func load() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: LinkLineTests.self).url(forResource: "linkline.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testCases() throws {
        let all = try load()
        XCTAssertGreaterThan(all.cases.count, 10)
        for c in all.cases {
            let got = LinkLine.of(c.src)
            if let url = c.url {
                XCTAssertEqual(got, LinkLine(url: url, label: c.label ?? ""), c.name)
            } else {
                XCTAssertNil(got, c.name)
            }
        }
    }

    func testLines() throws {
        for c in try load().lines {
            XCTAssertEqual(LinkLine.all(in: c.md).map(\.url), c.urls, c.name)
        }
    }

    func testSplit() {
        let parts = LinkLine.split("Please sign in.\n[Sign in](https://example.com/login)\nThen tell me.")
        XCTAssertEqual(parts.count, 3)
        if case let .link(l) = parts[1] { XCTAssertEqual(l.url, "https://example.com/login") } else { XCTFail("no link in the middle") }
    }
}
