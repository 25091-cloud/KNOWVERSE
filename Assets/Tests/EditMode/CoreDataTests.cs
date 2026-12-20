using System.Linq;
using Knowverse.Core.Data;
using Knowverse.Core.Json;
using NUnit.Framework;

namespace Knowverse.Tests
{
    public class JsonTests
    {
        [Test]
        public void ParsesAndRoundTrips()
        {
            var v = JsonParser.Parse("{\"a\":[1,2.5,\"x\\n\\u0041\",true,null],\"b\":{\"c\":-3e2}}");
            Assert.AreEqual(5, v["a"].Count);
            Assert.AreEqual(2.5, v["a"][1].AsDouble());
            Assert.AreEqual("x\nA", v["a"][2].AsString());
            Assert.IsTrue(v["a"][4].IsNull);
            Assert.AreEqual(-300, v["b"]["c"].AsInt());
            var again = JsonParser.Parse(JsonWriter.Write(v, true));
            Assert.AreEqual(JsonWriter.Write(v), JsonWriter.Write(again));
        }

        [TestCase("{\"a\":1,}")]
        [TestCase("{\"a\" 1}")]
        [TestCase("[1,2")]
        [TestCase("{\"a\":01}")]
        [TestCase("\"unterminated")]
        [TestCase("{} extra")]
        [TestCase("")]
        public void RejectsMalformedJson(string text)
        {
            Assert.IsFalse(JsonParser.TryParse(text, out _, out var error));
            Assert.IsNotNull(error);
        }

        [Test]
        public void RejectsExcessiveNesting()
        {
            var deep = new string('[', 100) + new string(']', 100);
            Assert.Throws<JsonParseException>(() => JsonParser.Parse(deep));
        }

        [Test]
        public void LenientIntegerReading()
        {
            var v = JsonParser.Parse("{\"a\":\"3\",\"b\":2.0,\"c\":2.5,\"d\":\"x\"}");
            Assert.AreEqual(3, v["a"].AsInt(-1));
            Assert.AreEqual(2, v["b"].AsInt(-1));
            Assert.IsFalse(v["c"].TryGetInt(out _));
            Assert.AreEqual(-1, v["d"].AsInt(-1));
            Assert.AreEqual(-1, v["missing"].AsInt(-1));
        }

        [Test]
        public void ExtractsObjectFromMarkdownFence()
        {
            var text = "Here you go:\n```json\n{\"a\": {\"b\": 1}}\n```";
            Assert.AreEqual("{\"a\": {\"b\": 1}}", JsonParser.ExtractObject(text));
            Assert.IsNull(JsonParser.ExtractObject("no json here"));
        }
    }

    public class AdventureValidationTests
    {
        [Test]
        public void ExampleSchemaParses()
        {
            var adv = AdventureCodec.FromJson(TestData.MinimalJson);
            Assert.AreEqual("Java Kingdom", adv.Title);
            Assert.AreEqual(1, adv.Levels.Count);
            Assert.AreEqual("What is Java?", adv.Levels[0].Missions[0].Questions[0].Text);
            // The user-facing example has no final challenge: lenient mode accepts it, strict mode does not.
            Assert.IsTrue(AdventureValidator.Validate(adv, requireFinalChallenge: false).IsValid);
            Assert.IsFalse(AdventureValidator.Validate(adv).IsValid);
        }

        [Test]
        public void ValidAdventurePassesAndRoundTrips()
        {
            var adv = TestData.Build(3);
            var r = AdventureValidator.Validate(adv);
            Assert.IsTrue(r.IsValid, r.Summary());
            var back = AdventureCodec.FromJson(AdventureCodec.ToJson(adv));
            Assert.IsTrue(AdventureValidator.Validate(back).IsValid);
            Assert.AreEqual(adv.TotalQuestions, back.TotalQuestions);
            Assert.AreEqual("L2-FINAL", back.Levels[1].FinalChallenge.Key);
            Assert.AreEqual("L3-M2", back.Levels[2].Missions[1].Key);
        }

        [Test]
        public void RequiresExactlyFourOptions()
        {
            var adv = TestData.Build(1);
            adv.Levels[0].Missions[0].Questions[0].Options.RemoveAt(3);
            var r = AdventureValidator.Validate(adv);
            Assert.IsFalse(r.IsValid);
            Assert.IsTrue(r.Errors.Any(e => e.Contains("exactly 4 options")));
        }

        [TestCase(-1)]
        [TestCase(4)]
        public void RejectsOutOfRangeAnswerIndex(int index)
        {
            var adv = TestData.Build(1);
            adv.Levels[0].Missions[1].Questions[2].CorrectAnswerIndex = index;
            var r = AdventureValidator.Validate(adv);
            Assert.IsTrue(r.Errors.Any(e => e.Contains("correctAnswerIndex")), r.Summary());
        }

        [Test]
        public void RejectsEmptyQuestionAndExplanation()
        {
            var adv = TestData.Build(1);
            adv.Levels[0].Missions[0].Questions[0].Text = "  ";
            adv.Levels[0].Missions[0].Questions[1].Explanation = "";
            var r = AdventureValidator.Validate(adv);
            Assert.IsTrue(r.Errors.Any(e => e.Contains(".question")));
            Assert.IsTrue(r.Errors.Any(e => e.Contains(".explanation")));
        }

        [Test]
        public void RejectsDuplicateIdsAndDuplicateOptions()
        {
            var adv = TestData.Build(2);
            adv.Levels[1].Id = 1;
            adv.Levels[0].Missions[1].Id = 1;
            adv.Levels[0].Missions[0].Questions[0].Options[1] = "option a";
            var r = AdventureValidator.Validate(adv);
            Assert.IsTrue(r.Errors.Any(e => e.Contains("duplicate level id")));
            Assert.IsTrue(r.Errors.Any(e => e.Contains("duplicate mission id")));
            Assert.IsTrue(r.Errors.Any(e => e.Contains("duplicate option")));
        }

        [Test]
        public void RejectsOverlongContent()
        {
            var adv = TestData.Build(1);
            adv.Title = new string('x', 200);
            Assert.IsFalse(AdventureValidator.Validate(adv).IsValid);
        }

        [Test]
        public void NormalisesXpAndDifficultyWithWarnings()
        {
            var adv = TestData.Build(1);
            var q = adv.Levels[0].Missions[0].Questions[0];
            q.XpReward = 9999; q.Difficulty = "hard";
            var r = AdventureValidator.Validate(adv);
            Assert.IsTrue(r.IsValid);
            Assert.AreEqual(50, q.XpReward);
            Assert.AreEqual("Hard", q.Difficulty);
            Assert.IsNotEmpty(r.Warnings);
        }

        [Test]
        public void MalformedAiPayloadFailsCleanly()
        {
            Assert.Throws<JsonParseException>(() => AdventureCodec.FromJson("{\"adventure\": {\"levels\": [ }"));
            var adv = AdventureCodec.FromJson("{\"adventure\": {\"title\": 5, \"levels\": \"nope\"}}");
            var r = AdventureValidator.Validate(adv);
            Assert.IsFalse(r.IsValid);
            Assert.IsTrue(r.Errors.Any(e => e.StartsWith("levels")));
        }

        [Test]
        public void SanitizesControlCharacters()
        {
            var adv = AdventureCodec.FromJson("{\"adventure\":{\"title\":\"  Hi\\u0007 there\\r\\n \"}}");
            Assert.AreEqual("Hi there", adv.Title);
        }
    }
}
