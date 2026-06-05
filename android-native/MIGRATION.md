# Nocturnal Dominion Android Migration

## Goal

This folder is the start of the real Android relocation. It is not a WebView wrapper.

The current React/Vite prototype remains the gameplay reference. The Android project will replace browser tech with native Android/libGDX modules.

## Current Structure

- `core/` contains portable game code:
  - domain models
  - pressure battle simulation
  - libGDX game entrypoint
- `android/` contains the Android launcher:
  - manifest
  - full-screen activity
  - no Google services
  - no browser/WebView

## First Migration Slice

Started with the battle system because true-scale armies are central to the Android direction.

Ported concepts:

- army particles
- battle sides
- pressure cells
- pressure-field movement
- local density/resistance/flank logic

The first `NocturnalDominionGame` screen seeds a simple red-vs-gray pressure battle so the Android renderer has something native to run before the full UI/game state is ported.

## Current Status

The Android project now builds and installs successfully with the Gradle wrapper and Android Studio's bundled JDK.

Current native sandbox features:

- full-screen libGDX renderer
- pressure-field particle battle
- device-responsive battlefield sizing
- on-screen HUD
- detail presets from `Low` to `Benchmark`
- touch-to-cycle performance presets on device

## Next Migration Steps

1. Port full `UNIT_DEFINITIONS` from TypeScript to Kotlin data.
2. Port battle result truth from `store/battleStore.ts`.
3. Add separate visible-particle count versus real-army-size controls.
4. Add local save storage.
5. Add a proper native menu and battle sandbox settings panel.
6. Replace web map with offline map/data layer.
