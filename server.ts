// The plugin on the server process: installs the fetch patch for model calls made here.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { installFetchPatch } from "./patch.ts";

export default defineFacet(() => {
	console.log(installFetchPatch());
});
