/**
 * The theme extensions receive (`ExtensionUIContext.theme`, custom-view factories): pi-tui's
 * active theme plus the text attribute helpers. coding-agent builds this facade in
 * `ui/extensions/render-output.tsx`, which the runner cannot import — coding-agent's exports map
 * subpaths to `src/*.ts` and that file is `.tsx` with no export entry — so it is rebuilt here
 * from the same pi-tui pieces.
 */
import type { ExtensionTheme } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { Theme } from "@oh-my-pi/pi-tui/theme/contract";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { bold, inverse, strikethrough, underline } from "@oh-my-pi/pi-tui/theme/theme";

/** pi-tui theme helpers extensions call on their theme. */
const THEME_HELPERS = new Map<PropertyKey, (text: string) => string>([
	["bold", bold],
	["underline", underline],
	["strikethrough", strikethrough],
	["inverse", inverse],
]);

/** One facade per theme, as in coding-agent. */
const facades = new WeakMap<Theme, ExtensionTheme>();

/** The active theme as extensions receive it: the same theme (methods bound to it) plus the helpers. */
export function currentExtensionTheme(): ExtensionTheme {
	const theme = currentTheme();
	let facade = facades.get(theme);
	if (!facade) {
		const italicHelper = (text: string): string => theme.style("em", text);
		facade = new Proxy(theme, {
			get(target, prop) {
				if (prop === "italic") return italicHelper;
				const helper = THEME_HELPERS.get(prop);
				if (helper) return helper;
				const value = Reflect.get(target, prop, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
			has: (target, prop) => prop === "italic" || THEME_HELPERS.has(prop) || Reflect.has(target, prop),
		}) as unknown as ExtensionTheme;
		facades.set(theme, facade);
	}
	return facade;
}
