// Only the route and presentation shells are substituted. The production
// AuthShell, session coordination, access recovery and HTTP client stay real.
export async function resolve(specifier, context, nextResolve) {
  let source;
  if (specifier === "next/navigation") {
    source = 'export function usePathname(){return globalThis.__oiTestPathname ?? "/portfolios"}';
  } else if (/(?:^|\/)features\/auth\/components\/AuthForm(?:\.tsx)?$/.test(specifier)) {
    source = 'export function AuthForm(){return null}';
  } else if (/(?:^|\/)features\/navigation\/components\/ApplicationShell(?:\.tsx)?$/.test(specifier)) {
    source = 'export function ApplicationShell({children}){return children}';
  }
  if (source !== undefined) {
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
