using Knowverse.Core.Typography;
using NUnit.Framework;

namespace Knowverse.Tests
{
    public class RtlTextTests
    {
        private static string U(params int[] codes)
        {
            var chars = new char[codes.Length];
            for (int i = 0; i < codes.Length; i++) chars[i] = (char)codes[i];
            return new string(chars);
        }

        [Test]
        public void LatinTextIsUntouched()
        {
            Assert.AreEqual("Hello (world) 42", RtlText.ToVisual("Hello (world) 42"));
            Assert.AreEqual("abc", RtlText.Shape("abc"));
            Assert.IsFalse(RtlText.ContainsRtl("Plain text"));
            Assert.IsNull(RtlText.FirstStrongIsRtl("123 !"));
        }

        [Test]
        public void ShapesContextualFormsAndLamAlef()
        {
            // مرحبا: initial meem, final reh, initial hah, medial beh, final alef
            Assert.AreEqual(U(0xFEE3, 0xFEAE, 0xFEA3, 0xFE92, 0xFE8E), RtlText.Shape("مرحبا"));
            // سلام: initial seen, lam-alef final ligature, isolated meem (alef does not join forward)
            Assert.AreEqual(U(0xFEB3, 0xFEFC, 0xFEE1), RtlText.Shape("سلام"));
            // لا on its own: isolated lam-alef
            Assert.AreEqual(U(0xFEFB), RtlText.Shape("لا"));
            // Hamza never joins; letters around it take isolated/final forms.
            Assert.AreEqual(U(0xFE91, 0xFE90, 0xFE80), RtlText.Shape("ببء"));
        }

        [Test]
        public void DropsDiacritics()
        {
            // كَتَبَ -> كتب (initial kaf, medial teh, final beh)
            Assert.AreEqual(U(0xFEDB, 0xFE98, 0xFE90), RtlText.Shape("كَتَبَ"));
        }

        [Test]
        public void ReversesArabicAndKeepsNumbersLeftToRight()
        {
            string word = RtlText.Shape("نعم"); // initial noon, medial ain, final meem
            Assert.AreEqual(U(0xFEE7, 0xFECC, 0xFEE2), word);
            Assert.AreEqual(U(0xFEE2, 0xFECC, 0xFEE7), RtlText.ReorderLine(word, true));

            // "عدد 25" in a right-to-left paragraph: the number goes to the left, still reading 25.
            string visual = RtlText.ToVisual("عدد 25");
            Assert.AreEqual("25 " + U(0xFEA9, 0xFEAA, 0xFECB), visual);
            Assert.IsTrue(RtlText.ToVisual("السؤال 10 من 12").Contains("10"));
            Assert.IsTrue(RtlText.ToVisual("الوقت 12:30").StartsWith("12:30"));
        }

        [Test]
        public void MixedLeftToRightParagraphKeepsLatinOrder()
        {
            string visual = RtlText.ToVisual("Your answer: نعم");
            Assert.AreEqual("Your answer: " + U(0xFEE2, 0xFECC, 0xFEE7), visual);
            // A Latin word inside an Arabic sentence keeps its spelling.
            Assert.IsTrue(RtlText.ToVisual("لغة Python سهلة").Contains("Python"));
        }

        [Test]
        public void MirrorsBracketsInRightToLeftRuns()
        {
            string visual = RtlText.ToVisual("(نعم)");
            Assert.AreEqual('(', visual[0]);
            Assert.AreEqual(')', visual[visual.Length - 1]);
        }

        [Test]
        public void HandlesMultipleLinesAndDirections()
        {
            string visual = RtlText.ToVisual("نعم\nYes");
            var lines = visual.Split('\n');
            Assert.AreEqual(2, lines.Length);
            Assert.AreEqual("Yes", lines[1]);
            Assert.IsTrue(RtlText.FirstStrongIsRtl("  نعم").Value);
            Assert.IsFalse(RtlText.FirstStrongIsRtl("Yes نعم").Value);
        }

        [Test]
        public void StripsRichTextTagsOnly()
        {
            Assert.AreEqual("Your answer: a < b", RtlText.StripTags("<color=#7CE6A0>Your answer: <b>a</b> < b</color>"));
        }
    }
}
