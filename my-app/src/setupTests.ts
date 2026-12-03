import { TextDecoder, TextEncoder } from "util";

// React Router v7 uses TextEncoder/TextDecoder, which the jsdom environment
// bundled with react-scripts' Jest 27 does not provide.
Object.assign(global, { TextEncoder, TextDecoder });
