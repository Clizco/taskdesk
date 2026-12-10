import CoreLocation
import SwiftUI
import UIKit

// Location sharing (docs/location.md, GitHub issue #880): the phone sends where the person is to their own agents,
// only while they turned it on (Settings › Behavior). Off by default. The server is the source of truth: an agent's
// card the person clicks can turn it on too, so the app reads GET /api/location each time it comes to the front and
// starts or stops the location updates to match, but never beyond what the person allowed on this phone (`allowed`,
// kept on the device): more than that first asks here ("Your Taskdesk asks to share your location"). The pure rules are `LocationRules`, the same as web/location.ts and
// Android's LocationRules.kt; all three run web/location.cases.json (LocationRulesTests). Never log a coordinate.

/// One position, as the phone sends it and the server keeps it. `at` in ms.
struct LocationFix: Codable, Equatable {
    var lat: Double
    var lon: Double
    var accuracy: Double
    var place: String?
    var city: String?
    var at: Double
}

/// GET /api/location (and POST /api/location/settings): the person's sharing state and their latest position.
struct LocationState: Decodable, Equatable {
    var mode: String
    var precision: String
    var since: Double?
    var fix: LocationFix?
}

/// A mode and a precision: the server's setting, or what the person allowed on this phone.
struct LocationSetting: Codable, Equatable {
    var mode: String
    var precision: String
}

/// The shared rules (web/location.ts): change them together.
enum LocationRules {
    static let modes = ["off", "open", "background"]
    static let precisions = ["exact", "city"]
    /// City level: degrees rounded to this grid (about 11 km north-south).
    static let cityGrid = 0.1
    /// City level: the accuracy said is at least this (m).
    static let cityAccuracy = 10000.0
    /// A new position goes out when it moved this far (m) from the last one sent…
    static let moveExact = 100.0
    static let moveCity = 2000.0
    /// …or when the last one sent is this old (ms).
    static let refreshMs = 15.0 * 60_000

    static func shareMode(_ v: String?) -> String {
        if let v, v == "open" || v == "background" { return v }
        return "off"
    }
    static func precision(_ v: String?) -> String { v == "exact" ? "exact" : "city" }

    /// Rounds half up (floor(x + 0.5)) to `per` steps per degree; never -0.
    static func round(_ v: Double, _ per: Double) -> Double {
        let r = (v * per + 0.5).rounded(.down) / per
        return r == 0 ? 0 : r
    }

    /// Whitespace collapsed to one space, trimmed, at most 120 characters.
    static func clip(_ s: String?) -> String {
        let words = (s ?? "").components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }
        return String(words.joined(separator: " ").prefix(120))
    }

    /// What is kept and shown at a precision: city level drops the street-level name and rounds the coordinates.
    static func coarsen(_ fix: LocationFix, _ precision: String) -> LocationFix {
        let city = clip(fix.city)
        if precision == "exact" {
            let named = clip(fix.place)
            let place = named.isEmpty ? city : named
            return LocationFix(lat: round(fix.lat, 1e5), lon: round(fix.lon, 1e5), accuracy: max(1, (fix.accuracy + 0.5).rounded(.down)),
                               place: place.isEmpty ? nil : place, city: city.isEmpty ? nil : city, at: fix.at)
        }
        return LocationFix(lat: round(fix.lat, 1 / cityGrid), lon: round(fix.lon, 1 / cityGrid), accuracy: max(cityAccuracy, (fix.accuracy + 0.5).rounded(.down)),
                           place: city.isEmpty ? nil : city, city: city.isEmpty ? nil : city, at: fix.at)
    }

    /// Distance in metres between two points (haversine).
    static func distance(_ aLat: Double, _ aLon: Double, _ bLat: Double, _ bLon: Double) -> Double {
        let r = 6371000.0
        let rad = { (d: Double) in d * .pi / 180 }
        let dLat = rad(bLat - aLat)
        let dLon = rad(bLon - aLon)
        let h = pow(sin(dLat / 2), 2) + cos(rad(aLat)) * cos(rad(bLat)) * pow(sin(dLon / 2), 2)
        return 2 * r * asin(min(1, h.squareRoot()))
    }

    struct Point: Equatable { var lat: Double; var lon: Double; var at: Double }

    /// Whether the phone sends this position: never while off, never in the background unless the mode says so; then
    /// the first one, one that moved far enough for the precision, or when the last one sent is refreshMs old.
    static func shouldSend(mode: String, precision: String, background: Bool, last: Point?, next: Point) -> Bool {
        if mode == "off" { return false }
        if background && mode != "background" { return false }
        guard let last else { return true }
        if next.at - last.at >= refreshMs { return true }
        return distance(last.lat, last.lon, next.lat, next.lon) >= (precision == "exact" ? moveExact : moveCity)
    }

    private static let rank = ["off": 0, "open": 1, "background": 2]

    /// Whether `next` shares no more than `was`: off, or not more often and not more precisely.
    static func sharesLess(_ was: LocationSetting, _ next: LocationSetting) -> Bool {
        let nextMode = shareMode(next.mode), wasMode = shareMode(was.mode)
        if nextMode == "off" { return true }
        if wasMode == "off" { return false }
        return rank[nextMode, default: 0] <= rank[wasMode, default: 0] && (precision(next.precision) == "city" || precision(was.precision) == "exact")
    }

    /// The phone's own check: the server's setting takes effect on this phone only within what the person allowed on
    /// this phone (nil: never allowed). Anything more first asks on the phone.
    static func withinAllowed(_ allowed: LocationSetting?, _ server: LocationSetting) -> Bool {
        sharesLess(allowed ?? LocationSetting(mode: "off", precision: "city"), server)
    }

    /// A position's age in words, as the server words it for the agents: "just now", "5 min ago", "3 h ago", "2 days ago".
    static func ageText(_ ms: Double) -> String {
        let p = ageParts(ms)
        switch p.unit {
        case .now: return "just now"
        case .min: return "\(p.n) min ago"
        case .hour: return "\(p.n) h ago"
        case .day: return "\(p.n) days ago"
        }
    }

    enum AgeUnit { case now, min, hour, day }
    static func ageParts(_ ms: Double) -> (unit: AgeUnit, n: Int) {
        let s = max(0, Int((ms / 1000 + 0.5).rounded(.down)))
        if s < 60 { return (.now, 0) }
        let m = s / 60
        if m < 60 { return (.min, m) }
        let h = m / 60
        if h < 48 { return (.hour, h) }
        return (.day, h / 24)
    }

    /// The same age in the app's language (the web's words in web/LocationShare.tsx).
    static func ageWords(_ ms: Double) -> String {
        let p = ageParts(ms)
        switch p.unit {
        case .now: return tr("just now")
        case .min: return tr("{n} min ago", ["n": p.n])
        case .hour: return tr("{n} h ago", ["n": p.n])
        case .day: return tr("{n} days ago", ["n": p.n])
        }
    }
}

/// The phone's half: reads the state, asks iOS for permission, and sends the position while sharing is on.
/// Mode "open": standard updates only while the app is in front. Mode "background": also iOS's significant-change
/// monitoring (needs "Always"), which wakes the app (or starts it again) after a move of about 500 m; no
/// `location` background mode needed.
@MainActor
final class LocationShare: NSObject, ObservableObject, CLLocationManagerDelegate {
    static let shared = LocationShare()
    /// The last mode and precision the server said, kept so a start in the background (a significant change woke the
    /// app) monitors again without waiting for the server.
    static let modeKey = "taskdesk-location-mode"
    static let precisionKey = "taskdesk-location-precision"
    private static let askedAlwaysKey = "taskdesk-location-asked-always"
    /// What the person allowed on this phone (a pick in Settings › Behavior, or Allow on the question); absent: never.
    static let allowedKey = "dev.taskdesk.location.allowed"
    /// The server's setting the question was shown for, so it shows once per change, not on every start.
    private static let askedKey = "dev.taskdesk.location.asked"

    @Published private(set) var mode: String
    @Published private(set) var precision: String
    @Published private(set) var state: LocationState?
    /// false: the server has no location sharing (an older one, 404) or this is the demo; the section hides.
    @Published private(set) var supported = false
    @Published private(set) var permission: CLAuthorizationStatus = .notDetermined
    @Published private(set) var error: String?
    /// The server's setting while it shares more than `allowed`: nothing beyond `allowed` goes out until the person
    /// answers (Allow, or Not now, which turns it off on the server).
    @Published private(set) var pending: LocationSetting?
    /// The question shown now (an alert at the app's root, `LocationAskAlert`).
    @Published var ask: LocationSetting?

    private let manager = CLLocationManager()
    private let geocoder = CLGeocoder()
    private var foreground = false
    private var updating = false
    private var monitoring = false
    private var sending = false
    /// The last position sent, memory only: at city level only the rounded one, never the exact position.
    private var last: LocationRules.Point?

    override init() {
        let d = UserDefaults.standard
        let kept = LocationSetting(mode: LocationRules.shareMode(d.string(forKey: LocationShare.modeKey)), precision: LocationRules.precision(d.string(forKey: LocationShare.precisionKey)))
        // Never more than allowed on this phone, also for a start in the background.
        let start = LocationShare.clamp(LocationShare.allowed, kept)
        mode = start.mode
        precision = start.precision
        super.init()
        manager.delegate = self
        permission = manager.authorizationStatus
    }

    /// What the person allowed on this phone, nil: never.
    static var allowed: LocationSetting? {
        get { UserDefaults.standard.data(forKey: allowedKey).flatMap { try? JSONDecoder().decode(LocationSetting.self, from: $0) } }
        set {
            if let newValue, let data = try? JSONEncoder().encode(newValue) { UserDefaults.standard.set(data, forKey: allowedKey) }
            else { UserDefaults.standard.removeObject(forKey: allowedKey) }
        }
    }

    private static var asked: LocationSetting? {
        get { UserDefaults.standard.data(forKey: askedKey).flatMap { try? JSONDecoder().decode(LocationSetting.self, from: $0) } }
        set {
            if let newValue, let data = try? JSONEncoder().encode(newValue) { UserDefaults.standard.set(data, forKey: askedKey) }
            else { UserDefaults.standard.removeObject(forKey: askedKey) }
        }
    }

    /// The most of `server` that stays within `allowed`: not more often, not more precisely.
    nonisolated static func clamp(_ allowed: LocationSetting?, _ server: LocationSetting) -> LocationSetting {
        let serverPrecision = LocationRules.precision(server.precision)
        guard let allowed, LocationRules.shareMode(allowed.mode) != "off", LocationRules.shareMode(server.mode) != "off" else {
            return LocationSetting(mode: "off", precision: serverPrecision)
        }
        let both = LocationRules.shareMode(server.mode) == "background" && LocationRules.shareMode(allowed.mode) == "background"
        let exact = serverPrecision == "exact" && LocationRules.precision(allowed.precision) == "exact"
        return LocationSetting(mode: both ? "background" : "open", precision: exact ? "exact" : "city")
    }

    var on: Bool { mode != "off" }
    var denied: Bool { permission == .denied || permission == .restricted }
    /// Background mode, but iOS allows only "While Using": nothing is sent in the background.
    var needsAlways: Bool { mode == "background" && permission == .authorizedWhenInUse }

    /// The phone listener, or nil without a pairing or in the demo (nothing to share there).
    private func api(direct: Bool) -> API? {
        guard let p = Pairing.load(), !p.isDemo else { return nil }
        var a = API(pairing: p)
        a.direct = direct
        return a
    }

    /// The app started (also in the background, woken by a significant change): monitor again as last set.
    func launched() {
        apply()
    }

    /// The app came to the front or left it.
    func setForeground(_ active: Bool) {
        foreground = active
        apply()
        if active { Task { await sync() } }
    }

    /// Reads the state from the server and follows it.
    func sync() async {
        guard let api = api(direct: false) else {
            supported = false
            state = nil
            follow(mode: "off", precision: precision)
            return
        }
        do {
            let s = try JSONDecoder().decode(LocationState.self, from: await api.send("/api/location", timeout: 15))
            supported = true
            state = s
            follow(mode: s.mode, precision: s.precision)
        } catch APIError.http(404, _) {
            // An older server: no location sharing there.
            supported = false
            state = nil
            follow(mode: "off", precision: precision)
        } catch {
            // Offline: keep what was last said.
        }
    }

    /// The person's pick in Settings › Behavior. Instant: the picker moves at once; a failed call moves it back.
    /// The pick is what the person allows on this phone (`allowed`); the server gets all of it (mode and precision),
    /// so a larger setting the server had is replaced by it.
    func set(mode next: String? = nil, precision nextPrecision: String? = nil) async {
        guard let api = api(direct: false) else { return }
        let before = LocationSetting(mode: mode, precision: precision), allowedBefore = LocationShare.allowed
        error = nil
        let choice = LocationSetting(mode: LocationRules.shareMode(next ?? mode), precision: LocationRules.precision(nextPrecision ?? precision))
        LocationShare.allowed = choice
        if choice.mode == "off" { last = nil }
        follow(mode: choice.mode, precision: choice.precision)
        var body: [String: Any] = ["mode": choice.mode]
        if choice.mode != "off" { body["precision"] = choice.precision }
        do {
            let s = try JSONDecoder().decode(LocationState.self, from: await api.send("/api/location/settings", method: "POST", body: body, timeout: 15))
            state = s
            follow(mode: s.mode, precision: s.precision)
            // A new precision: the next position goes out at once with it.
            if nextPrecision != nil { last = nil }
        } catch {
            LocationShare.allowed = allowedBefore
            take(before)
            self.error = error.localizedDescription
        }
    }

    /// Allow on the question: the server's setting becomes what this phone allows, and sharing starts (iOS asks for
    /// its permission now, the app is in front).
    func allow() {
        guard let s = pending ?? ask else { return }
        ask = nil
        LocationShare.allowed = s
        follow(mode: s.mode, precision: s.precision)
    }

    /// Not now on the question: nothing beyond `allowed` is shared, and the server turns sharing off, so the agents know.
    func notNow() async {
        ask = nil
        guard let api = api(direct: false) else { return }
        error = nil
        do {
            let s = try JSONDecoder().decode(LocationState.self, from: await api.send("/api/location/settings", method: "POST", body: ["mode": "off"], timeout: 15))
            state = s
            follow(mode: s.mode, precision: s.precision)
        } catch {
            // Offline: still nothing beyond `allowed` goes out, and the question is not asked again for this setting.
            self.error = error.localizedDescription
        }
    }

    /// Takes the server's mode and precision. Within what this phone allows, it applies; beyond it, only the part within
    /// `allowed` applies and the person is asked once per new setting (in front only, where the alert can show).
    private func follow(mode m: String, precision p: String) {
        let server = LocationSetting(mode: LocationRules.shareMode(m), precision: LocationRules.precision(p))
        let allowed = LocationShare.allowed
        if LocationRules.withinAllowed(allowed, server) {
            pending = nil
            ask = nil
            LocationShare.asked = nil
            take(server)
            return
        }
        pending = server
        take(LocationShare.clamp(allowed, server))
        if let a = ask, a != server { ask = nil }
        if foreground, LocationShare.asked != server {
            LocationShare.asked = server
            ask = server
        }
    }

    /// Runs this phone's own mode and precision: keeps them for a start in the background, starts or stops updates.
    private func take(_ s: LocationSetting) {
        let m = LocationRules.shareMode(s.mode), p = LocationRules.precision(s.precision)
        // Off, or another precision: the last position goes (an exact one never stays kept at city level).
        if m == "off" || p != precision { last = nil }
        if m != mode { mode = m }
        if p != precision { precision = p }
        UserDefaults.standard.set(m, forKey: LocationShare.modeKey)
        UserDefaults.standard.set(p, forKey: LocationShare.precisionKey)
        apply()
    }

    /// Asks iOS for what the mode needs (only while the app is in front, where the prompt can show) and runs the
    /// updates that fit: standard updates while in front, significant changes for the background.
    private func apply() {
        permission = manager.authorizationStatus
        if on && foreground {
            if permission == .notDetermined {
                manager.requestWhenInUseAuthorization()
            } else if mode == "background", permission == .authorizedWhenInUse, !UserDefaults.standard.bool(forKey: LocationShare.askedAlwaysKey) {
                // iOS shows the "Always" prompt once; after that only iOS Settings changes it.
                UserDefaults.standard.set(true, forKey: LocationShare.askedAlwaysKey)
                manager.requestAlwaysAuthorization()
            }
        }
        let allowed = permission == .authorizedWhenInUse || permission == .authorizedAlways
        let wantUpdates = on && foreground && allowed
        if wantUpdates {
            manager.desiredAccuracy = precision == "exact" ? kCLLocationAccuracyHundredMeters : kCLLocationAccuracyKilometer
            manager.distanceFilter = kCLDistanceFilterNone // shouldSend decides; the refresh needs updates while still
            if !updating { manager.startUpdatingLocation(); updating = true }
        } else if updating {
            manager.stopUpdatingLocation()
            updating = false
        }
        let wantMonitoring = mode == "background" && permission == .authorizedAlways && CLLocationManager.significantLocationChangeMonitoringAvailable()
        if wantMonitoring {
            if !monitoring { manager.startMonitoringSignificantLocationChanges(); monitoring = true }
        } else if monitoring {
            manager.stopMonitoringSignificantLocationChanges()
            monitoring = false
        }
    }

    /// One measured position: sent when the rules say so, coarsened to the precision, with the place's name. At city
    /// level only the rounded position is used from here on: for the rules (a move to another grid cell), for the
    /// reverse lookup (Apple's geocoder never gets the exact position) and as the last position kept.
    private func consider(lat exactLat: Double, lon exactLon: Double, accuracy: Double, at: Double) async {
        let exact = precision == "exact"
        let lat = exact ? exactLat : LocationRules.round(exactLat, 1 / LocationRules.cityGrid)
        let lon = exact ? exactLon : LocationRules.round(exactLon, 1 / LocationRules.cityGrid)
        let next = LocationRules.Point(lat: lat, lon: lon, at: at)
        guard !sending, LocationRules.shouldSend(mode: mode, precision: precision, background: !foreground, last: last, next: next) else { return }
        guard let api = api(direct: true) else {
            follow(mode: "off", precision: precision)
            return
        }
        sending = true
        let time = BackgroundTime()
        defer { sending = false; time.end() }
        let names = await placeNames(lat: lat, lon: lon)
        let fix = LocationRules.coarsen(LocationFix(lat: lat, lon: lon, accuracy: accuracy, place: exact && precision == "exact" ? names.place : nil, city: names.city, at: at), precision)
        var body: [String: Any] = ["lat": fix.lat, "lon": fix.lon, "accuracy": fix.accuracy, "at": fix.at]
        if let p = fix.place { body["place"] = p }
        if let c = fix.city { body["city"] = c }
        do {
            let data = try await api.send("/api/location", method: "POST", body: body, timeout: 15)
            // Kept only while the precision is still the one it was measured for (an exact one never stays at city level).
            if (precision == "exact") == exact { last = next }
            let r = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            if r?["kept"] as? Bool != false, var s = state { s.fix = fix; state = s }
            if let m = r?["mode"] as? String { follow(mode: m, precision: r?["precision"] as? String ?? precision) }
        } catch APIError.http(409, _) {
            // Turned off elsewhere (the web, an agent shared less): stop.
            if var s = state { s.mode = "off"; s.fix = nil; state = s }
            follow(mode: "off", precision: precision)
        } catch APIError.http(404, _) {
            supported = false
            follow(mode: "off", precision: precision)
        } catch {
            // Offline: the next update tries again.
        }
    }

    /// The place's name from iOS's reverse lookup: "street or name, city" and "city, country".
    private func placeNames(lat: Double, lon: Double) async -> (place: String?, city: String?) {
        guard let mark = try? await geocoder.reverseGeocodeLocation(CLLocation(latitude: lat, longitude: lon)).first else { return (nil, nil) }
        let town = mark.locality ?? mark.subAdministrativeArea ?? mark.administrativeArea
        let city = [town, mark.country].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let street = mark.name ?? mark.thoroughfare
        let place = [street, town == street ? nil : town].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        return (place.isEmpty ? nil : place, city.isEmpty ? nil : city)
    }

    nonisolated func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        Task { @MainActor in self.apply() }
    }

    nonisolated func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last, l.horizontalAccuracy >= 0 else { return }
        let lat = l.coordinate.latitude, lon = l.coordinate.longitude, accuracy = l.horizontalAccuracy
        let at = l.timestamp.timeIntervalSince1970 * 1000
        Task { @MainActor in await self.consider(lat: lat, lon: lon, accuracy: accuracy, at: at) }
    }

    nonisolated func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        // No position this time (e.g. no signal): the next update tries again. Nothing logged, no coordinates.
    }
}

/// Time to finish one send after iOS woke the app in the background for a significant change.
@MainActor
private final class BackgroundTime {
    private var id = UIBackgroundTaskIdentifier.invalid

    init() {
        id = UIApplication.shared.beginBackgroundTask(withName: "Location") { [weak self] in
            MainActor.assumeIsolated { self?.end() }
        }
    }

    func end() {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}

/// Settings › Behavior's "Location" section. Hidden while the server has no location sharing (older server, demo);
/// BehaviorView reads the state each time it shows (`LocationShare.sync`).
struct LocationSection: View {
    @ObservedObject private var location = LocationShare.shared
    @State private var now = Date()
    /// The age in the footer moves on while the page is open.
    private let tick = Timer.publish(every: 30, on: .main, in: .common).autoconnect()

    var body: some View {
        Group {
            if location.supported {
                Section {
                    Picker(tr("Location sharing"), selection: Binding(get: { location.mode }, set: { m in Task { await location.set(mode: m) } })) {
                        Text(tr("Off")).tag("off")
                        Text(tr("While the app is open")).tag("open")
                        Text(tr("Also in the background")).tag("background")
                    }
                    if location.on {
                        Picker(tr("Precision"), selection: Binding(get: { location.precision }, set: { p in Task { await location.set(precision: p) } })) {
                            Text(tr("City level")).tag("city")
                            Text(tr("Exact")).tag("exact")
                        }
                        if location.denied || location.needsAlways {
                            Text(location.denied ? tr("Location access for Taskdesk is off in iOS Settings.") : tr("In the background only with location access “Always”: change it in iOS Settings."))
                                .font(.footnote).foregroundStyle(Palette.danger)
                            Button(tr("Open iOS Settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                        }
                    }
                    // The question was answered elsewhere or dismissed: the same choice stays here, without asking again.
                    if let p = location.pending, location.ask == nil {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr("Your Taskdesk asks to share your location"))
                            Text(LocationAskAlert.how(p)).font(.footnote).foregroundStyle(.secondary)
                        }
                        Button(tr("Allow")) { location.allow() }
                        Button(tr("Not now")) { Task { await location.notNow() } }
                    }
                } header: { Text(tr("Location")) } footer: {
                    Text(footer)
                }
            }
        }
        .onReceive(tick) { now = $0 }
    }

    private var footer: String {
        var lines: [String] = []
        if let e = location.error { lines.append(e) }
        if let fix = location.state?.fix {
            let name = fix.place ?? fix.city ?? tr("a position")
            lines.append(tr("Last shared: {place} · {age}", ["place": name, "age": LocationRules.ageWords(now.timeIntervalSince1970 * 1000 - fix.at)]))
        } else {
            lines.append(tr("Nothing shared yet"))
        }
        lines.append(tr("Only the latest position is kept, only your own agents read it."))
        return lines.joined(separator: "\n")
    }
}

/// The question when the server's setting shares more than the person allowed on this phone (an agent's card clicked
/// on another device, a change on the server alone): Allow takes it as this phone's own, Not now turns it off on the
/// server. Shown once per new setting (`LocationShare.follow`); Settings › Behavior keeps it until answered.
struct LocationAskAlert: ViewModifier {
    @ObservedObject private var location = LocationShare.shared

    func body(content: Content) -> some View {
        content.alert(tr("Your Taskdesk asks to share your location"), isPresented: Binding(get: { location.ask != nil }, set: { if !$0 { location.ask = nil } }), presenting: location.ask) { _ in
            Button(tr("Allow")) { location.allow() }
            Button(tr("Not now"), role: .cancel) { Task { await location.notNow() } }
        } message: { s in
            Text(LocationAskAlert.how(s))
        }
    }

    /// How the setting shares, in words: "While the app is open, city level".
    static func how(_ s: LocationSetting) -> String {
        let exact = LocationRules.precision(s.precision) == "exact"
        if LocationRules.shareMode(s.mode) == "background" {
            return exact ? tr("Also in the background, exact") : tr("Also in the background, city level")
        }
        return exact ? tr("While the app is open, exact") : tr("While the app is open, city level")
    }
}
