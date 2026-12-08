# Service logos (M39b)

Shown beside a "not set up" reply in the notch, in their own colours. Each is the brand's own
artwork, downloaded 2026-12-08 on Sejal's say, from the brand's own site. They are not edited, with
one exception noted below. The notch is black, so the light-on-dark variant is used where a brand
offers one.

| File | Source |
|---|---|
| `gmail.svg` | Google, `https://www.gstatic.com/images/branding/productlogos/gmail_2026/v2/web/192px.svg` (the logo on workspace.google.com/products/gmail) |
| `calendar.svg` | Google, `https://www.gstatic.com/images/branding/productlogos/calendar_2026/v2/web/192px.svg` (the logo on workspace.google.com/products/calendar). **Edited:** `viewBox="0 0 192 192"` added, since without one an `<img>` crops it instead of scaling it. |
| `slack.svg` | Slack, `https://a.slack-edge.com/1f40066/marketing/img/nav/logo.svg` (the mark on slack.com/media-kit) |
| `notion.svg` | Notion, `https://www.notion.com/front-static/shared/logos/block-sticker.svg` (notion.com's own icon) |
| `linear.svg` | Linear, `logo-light.svg` from `https://static.linear.app/design-assets/Linear-Brand-Assets.zip` (linear.app/brand) |
| `github.svg` | GitHub, `GitHub Logos/SVG/GitHub_Invertocat_White.svg` from `https://brand.github.com/GitHub_Logos.zip` (github.com/logos) |

Each file was read before it was bundled: none holds a script, a link or an embedded image. They load
under the renderer's CSP (`img-src 'self' data:`), as bundled files or inlined by Vite.

The logos are the brands' trademarks, used only to name the service a reply is about. Before
replacing one, take it from the brand's own page again, and update this table.
