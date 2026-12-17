package e2e_test

import (
	"reflect"
	"slices"
	"sort"
	"testing"
)

// translationKeyCase is one source text and the keys that parseTranslationKeys must read from it.
type translationKeyCase struct {
	name   string
	source string
	want   []string
	found  bool
}

// readableTranslationLayouts are the layouts a formatter can produce; each must give its keys.
var readableTranslationLayouts = []translationKeyCase{
	{
		name:   "one line layout",
		source: `const MESSAGE_KEYS = new Map(Object.entries({ "first message": "server.first", "second \"quoted\"": "server.second" }));`,
		want:   []string{`first message`, `second \"quoted\"`},
		found:  true,
	},
	{
		name:   "layout before the formatter, with the entries on the opening line of the map",
		source: "const MESSAGE_KEYS = new Map(Object.entries({\n  \"first message\": \"server.first\",\n  \"second message\": \"server.second\",\n}));",
		want:   []string{"first message", "second message"},
		found:  true,
	},
	{
		name: "Prettier layout with the arguments on their own lines",
		source: `const MESSAGE_KEYS = new Map(
  Object.entries({
    "first message": "server.first",
    "second message":
      "server.second",
  }),
);`,
		want:  []string{"first message", "second message"},
		found: true,
	},
	{
		name:   "spaces before the colon and a trailing comma after the entries",
		source: "const MESSAGE_KEYS=new Map( Object.entries( {\n  \"first message\" : \"server.first\",\n} ) , ) ;",
		want:   []string{"first message"},
		found:  true,
	},
	{
		name: "only the named map is read",
		source: `const OTHER_KEYS = new Map(
  Object.entries({
    "other message": "server.other",
  }),
);
const MESSAGE_KEYS = new Map(
  Object.entries({
    "first message": "server.first",
  }),
);`,
		want:  []string{"first message"},
		found: true,
	},
}

// unreadableTranslationMaps are sources without the named map in a readable form; each must report that it was not found.
var unreadableTranslationMaps = []translationKeyCase{
	{name: "map missing", source: `const OTHER_KEYS = new Map(Object.entries({ "a": "b" }));`},
	{name: "map renamed", source: "const MESSAGES = new Map(\n  Object.entries({\n    \"a\": \"b\",\n  }),\n);"},
	{name: "map built another way", source: `const MESSAGE_KEYS = new Map([["a", "b"]]);`},
	{name: "map without keys", source: "const MESSAGE_KEYS = new Map(\n  Object.entries({}),\n);"},
}

// TestParseTranslationKeys checks that the translation map reader accepts the layouts a formatter can produce
// and still reports a missing, renamed, or empty map instead of passing silently.
func TestParseTranslationKeys(t *testing.T) {
	for _, test := range slices.Concat(readableTranslationLayouts, unreadableTranslationMaps) {
		t.Run(test.name, func(t *testing.T) {
			keys, found := parseTranslationKeys(test.source, "MESSAGE_KEYS")
			if found != test.found {
				t.Fatalf("found = %t, want %t", found, test.found)
			}
			var got []string
			for key := range keys {
				got = append(got, key)
			}
			sort.Strings(got)
			want := append([]string(nil), test.want...)
			sort.Strings(want)
			if len(got) != 0 || len(want) != 0 {
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("keys = %q, want %q", got, want)
				}
			}
		})
	}
}

// TestServerMessageKeysAreListedInFormattedSource reads the real serverMessages.js and fails when a map comes back empty,
// so a layout the reader cannot handle is reported here and not as a pass with no keys.
func TestServerMessageKeysAreListedInFormattedSource(t *testing.T) {
	source := readRepositoryFile(t, "frontend/public/js/utils/serverMessages.js")
	for _, name := range []string{"MESSAGE_KEYS", "INVALID_FIELD_KEYS"} {
		if keys := translationKeys(t, source, name); len(keys) < 5 {
			t.Errorf("%s lists only %d keys", name, len(keys))
		}
	}
}
