# Zephyr 2026 — Simple 2D Campus Maps

This isolated static app provides three color-specific campus map URLs:

- Green: `/group-a/`
- Red: `/group-b/`
- Blue: `/group-c/`

It is a fixed top-down 2D campus diagram. It draws the campus walkways, the selected color's full location-to-location route, and location markers. It does not use geolocation, GPS, Google Maps, Street View, 3D rendering, tracking pointers, or event timing.

## One-time GitHub Pages setup

The repository's Pages site is not enabled yet. The repository owner must enable it once:

1. Open **Settings → Pages** in this repository.
2. Under **Build and deployment**, choose **GitHub Actions** as the source.
3. Save the setting.
4. Open **Actions → Deploy Zephyr 2D Campus Maps** and choose **Run workflow** on `main`.

After the workflow succeeds, the landing page and three map URLs will be available on GitHub Pages. Future pushes that change this folder or its workflow deploy automatically.
