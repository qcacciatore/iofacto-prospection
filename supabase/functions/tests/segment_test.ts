import { assertEquals } from "jsr:@std/assert@1";
import { searchQueries, segmentLabel } from "../_shared/segment.ts";

Deno.test("segmentation des mots collés", () => {
  assertEquals(segmentLabel("abcdnuisibles"), "abcd nuisibles");
  assertEquals(segmentLabel("accessoiresoiree"), "accessoire soiree");
  assertEquals(segmentLabel("conciergerie"), "conciergerie");
});

Deno.test("requêtes générées", () => {
  assertEquals(searchQueries("abrialsarl"), ["abrialsarl", "abrial"]);
  assertEquals(searchQueries("2pconciergerie"), ["2pconciergerie", "2p conciergerie", "2 p conciergerie"]);
  assertEquals(searchQueries("menuiserie dupont"), ["menuiserie dupont"]);
  assertEquals(searchQueries("6mstudio"), ["6mstudio", "6m studio", "6 m studio"]);
});
