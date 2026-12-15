// Image assets resolve to a numeric asset id in React Native (require/import).
declare module '*.png' {
  const asset: number
  export default asset
}
