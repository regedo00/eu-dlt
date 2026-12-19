// /mcp uses the public layout without the loading boundary in app/(public)/loading.tsx. Its page is
// larger than React's progressive chunk size, so inside that boundary it would be streamed hidden and
// shown only with JavaScript on. Here the whole page is in the first HTML and works without JavaScript.
export { default, generateMetadata } from "../(public)/layout";
