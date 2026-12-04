import { describe, expect, it } from "vitest";
import {
  DocumentFileName,
  formatFileSize,
  mimeFromFileName,
  titleFromFileName,
  UpdateDocumentRequest,
  UploadDocumentQuery,
} from "./documents";

describe("documents", () => {
  it("dépôt : catégorie, titre et nom de fichier obligatoires ; date facultative jamais future", () => {
    expect(
      UploadDocumentQuery.safeParse({
        category: "prescription",
        title: " Ordonnance ",
        fileName: "ordo.pdf",
      }).data,
    ).toEqual({
      category: "prescription",
      title: "Ordonnance",
      fileName: "ordo.pdf",
    });
    expect(
      UploadDocumentQuery.safeParse({
        category: "x",
        title: "a",
        fileName: "a.pdf",
      }).success,
    ).toBe(false);
    expect(
      UploadDocumentQuery.safeParse({
        category: "other",
        title: "  ",
        fileName: "a.pdf",
      }).success,
    ).toBe(false);
    expect(
      UploadDocumentQuery.safeParse({
        category: "other",
        title: "<b>x</b>",
        fileName: "a.pdf",
      }).success,
    ).toBe(false);
    expect(
      UploadDocumentQuery.safeParse({
        category: "other",
        title: "a",
        fileName: "a.pdf",
        documentDate: "2999-01-01",
      }).success,
    ).toBe(false);
    expect(
      UpdateDocumentRequest.parse({ category: "report", title: "Bilan" })
        .documentDate,
    ).toBeNull();
  });

  it("nom de fichier : ni chemin ni caractère de contrôle", () => {
    for (const bad of [
      "../../etc/passwd",
      "a\\b.pdf",
      "a\u0000.pdf",
      "",
      "x".repeat(256),
    ])
      expect(DocumentFileName.safeParse(bad).success).toBe(false);
    expect(DocumentFileName.parse("Analyse sang (mars).pdf")).toBe(
      "Analyse sang (mars).pdf",
    );
  });

  it("aides : taille lisible, titre proposé, format d’après l’extension", () => {
    expect(formatFileSize(500)).toBe("500 octets");
    expect(formatFileSize(1536)).toBe("1,5 Ko");
    expect(formatFileSize(30 * 1024 * 1024)).toBe("30 Mo");
    expect(formatFileSize(3 * 1024 ** 3)).toBe("3 Go");
    expect(titleFromFileName("bilan_sanguin-2030.PDF")).toBe(
      "bilan sanguin 2030",
    );
    expect(titleFromFileName(".pdf")).toBe("Document");
    expect(mimeFromFileName("scan.JPG")).toBe("image/jpeg");
    expect(mimeFromFileName("photo.png")).toBe("image/png");
    expect(mimeFromFileName("a.pdf")).toBe("application/pdf");
    expect(mimeFromFileName("virus.exe")).toBeNull();
  });
});
