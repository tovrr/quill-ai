/** The year is read when the page is served, so it changes by itself on January 1. */
export function Copyright() {
  return <>© {new Date().getFullYear()} Nirlo</>;
}
