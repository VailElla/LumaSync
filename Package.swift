// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "LumaSync",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "StrobeCore", targets: ["StrobeCore"]),
        .library(name: "StrobeBLE", targets: ["StrobeBLE"]),
    ],
    targets: [
        .target(name: "StrobeCore", path: "Packages/StrobeCore"),
        .target(name: "StrobeBLE", dependencies: ["StrobeCore"], path: "Packages/StrobeBLE"),
        .testTarget(name: "StrobeTests", dependencies: ["StrobeCore", "StrobeBLE"], path: "Packages/StrobeTests"),
    ]
)
