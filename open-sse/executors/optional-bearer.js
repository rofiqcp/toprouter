import { DefaultExecutor } from "./default.js";

export class OptionalBearerExecutor extends DefaultExecutor {
  constructor(provider) {
    super(provider);
    this.noAuth = true;
  }

  buildHeaders(credentials = {}, stream = true, ...rest) {
    const headers = super.buildHeaders(credentials, stream, ...rest);
    const token = credentials?.apiKey || credentials?.accessToken;
    if (!token || token === "public" || token === "no-key") {
      delete headers.Authorization;
      delete headers["x-api-key"];
    }
    return headers;
  }
}

export default OptionalBearerExecutor;
