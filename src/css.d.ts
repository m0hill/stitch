import "react"

// The design tokens are CSS custom properties set inline (--ink, --rond, …); React passes them
// through as they are.
declare module "react" {
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined
  }
}
