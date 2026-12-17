/** @fileoverview The technology catalog shared by the sample jobs and the demo's technology library. */

const names = [
  "React",
  "TypeScript",
  "JavaScript",
  "Python",
  "Go",
  "Swift",
  "AppKit",
  "Kubernetes",
  "PostgreSQL",
  "Azure",
  "AWS",
  "Terraform",
  "Kafka",
  "GraphQL",
  "TensorFlow",
  "PyTorch",
  "Docker",
];

const aliasesByName = {
  TypeScript: ["TS"],
  JavaScript: ["JS"],
  Kubernetes: ["K8s"],
};

const idFor = (name) =>
  `tech-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")}`;

/** Canonical technology catalog for the fictional demo opportunities. */
export const initialTechnologies = names.map((name) => ({
  id: idFor(name),
  name,
  aliases: aliasesByName[name] || [],
}));

/**
 * Builds the catalog record of one technology.
 * @param {string} name - Canonical technology name.
 * @returns {{ id: string, name: string }} The record with its generated identifier.
 */
export function technologyRecord(name) {
  return { id: idFor(name), name };
}
