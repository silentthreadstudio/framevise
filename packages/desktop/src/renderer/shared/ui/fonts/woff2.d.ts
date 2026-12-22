/** A font imported as a file: the address the bundler gave it. */
declare module "*.woff2" {
  const url: string;
  export default url;
}
