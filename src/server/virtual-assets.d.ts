declare module 'virtual:short-final-assets' {
  const assets: Record<
    string,
    {
      type: string;
      text?: string;
      base64?: string;
    }
  >;
  export default assets;
}
