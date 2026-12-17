declare module 'typr.js' {
  interface Font {
    cmap: object
    glyf: unknown[]
  }
  const Typr: {
    parse(bytes: Uint8Array): Font
    U: {
      codeToGlyph(font: Font, code: number): number
      glyphToPath(font: Font, glyph: number): { cmds: string[]; crds: number[] }
    }
  }
  export default Typr
}
