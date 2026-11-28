import { describe, it, expect } from "vitest";
import { parseDocument, parseReference, extractSurnames, sentencesWithOffsets } from "../src/lib/parse";

describe("parseReference", () => {
  it("parses APA", () => {
    const r = parseReference(
      "Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998–6008. https://doi.org/10.48550/arXiv.1706.03762",
      "1"
    );
    expect(r.year).toBe(2017);
    expect(r.title).toBe("Attention is all you need");
    expect(r.authors).toEqual(["Vaswani", "Shazeer", "Parmar"]);
    expect(r.venue).toBe("Advances in Neural Information Processing Systems");
    expect(r.doi).toBe("10.48550/arxiv.1706.03762");
  });
  it("parses IEEE", () => {
    const r = parseReference(
      'K. He, X. Zhang, S. Ren, and J. Sun, "Deep residual learning for image recognition," in Proc. IEEE CVPR, 2016, pp. 770–778.',
      "2"
    );
    expect(r.title).toBe("Deep residual learning for image recognition");
    expect(r.year).toBe(2016);
    expect(r.authors).toEqual(["He", "Zhang", "Ren", "Sun"]);
  });
  it("parses loose format", () => {
    const r = parseReference("Smith J, Lee K. Sleep and memory consolidation in teens. Nature Neuroscience, 2019.", "3");
    expect(r.year).toBe(2019);
    expect(r.title).toBe("Sleep and memory consolidation in teens");
  });
});

describe("extractSurnames", () => {
  it("handles et al and initials", () => {
    expect(extractSurnames("Walker, M. P., et al.")).toEqual(["Walker"]);
    expect(extractSurnames("Jane Doe and John Roe")).toEqual(["Doe", "Roe"]);
  });
});

describe("sentences", () => {
  it("keeps et al. inside a sentence", () => {
    const s = sentencesWithOffsets("Lee et al. (2019) found X. Then Y happened [2]. Done");
    expect(s.map((x) => x.text)).toEqual(["Lee et al. (2019) found X.", "Then Y happened [2].", "Done"]);
  });
});

describe("parseDocument", () => {
  it("links numeric citations including ranges", () => {
    const doc = parseDocument(`Transformers changed NLP [1]. ResNets made deep nets trainable [2, 3]. Many agree [1-3].

References
[1] Vaswani, A. (2017). Attention is all you need. NeurIPS.
[2] He, K. (2016). Deep residual learning for image recognition. CVPR.
[3] Smith, J. (2020). A made up paper about nothing. Journal of Nothing.`);
    expect(doc.references).toHaveLength(3);
    expect(doc.style).toBe("numeric");
    expect(doc.claims.map((c) => c.refIds)).toEqual([["1"], ["2", "3"], ["1", "2", "3"]]);
  });
  it("links author-year citations", () => {
    const doc = parseDocument(`Sleep helps memory (Walker & Stickgold, 2004; Diekelmann, 2010). Lee et al. (2019) disagree.

Works Cited
Walker, M. P., & Stickgold, R. (2004). Sleep-dependent learning and memory consolidation. Neuron, 44(1), 121-133.
Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114-126.
Lee, K., Park, J., & Kim, S. (2019). Sleep does nothing for memory. Journal of Sleep, 3, 1-2.`);
    expect(doc.style).toBe("author-year");
    expect(doc.claims).toHaveLength(2);
    expect(doc.claims[0].refIds).toEqual(["1", "2"]);
    expect(doc.claims[1].refIds).toEqual(["3"]);
  });
});
