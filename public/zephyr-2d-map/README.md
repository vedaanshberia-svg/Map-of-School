# Zephyr 2026 — Simple 2D Campus Maps

This isolated static app provides three color-specific campus map URLs:

- Green: `/group-a/`
- Red: `/group-b/`
- Blue: `/group-c/`

It is a fixed top-down 2D campus diagram. It draws the campus walkways, the selected color's complete location-to-location route, and location markers. It does not use geolocation, GPS, Google Maps, Street View, 3D rendering, a tracking pointer, or event timing.

The GitHub Actions workflow at `.github/workflows/deploy-zephyr-2d-map.yml` publishes this directory as a GitHub Pages site. The workflow attempts to enable Pages for the repository when first deployed.