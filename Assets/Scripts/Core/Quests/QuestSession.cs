using System;
using System.Collections.Generic;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;

namespace Knowverse.Core.Quests
{
    public enum QuestSessionState { NotStarted, AwaitingAnswer, ShowingFeedback, Completed }

    public struct AnswerFeedback
    {
        public bool IsCorrect;
        public int SelectedDisplayIndex;
        public int CorrectDisplayIndex;
        public string Explanation;
        public int XpForQuestion;
    }

    /// <summary>
    /// MCQ state machine for one mission: one question at a time, immediate evaluation and explanation,
    /// then a final result. Options are shuffled per attempt (the AI tends to put the answer first);
    /// answers are recorded in the ORIGINAL option order so the server can grade them.
    /// </summary>
    public sealed class QuestSession
    {
        public Mission Mission { get; }
        public QuestSessionState State { get; private set; } = QuestSessionState.NotStarted;
        public int CurrentIndex { get; private set; } = -1;
        public int QuestionCount => Mission.Questions.Count;
        public int CorrectCount { get; private set; }
        public int RunningXp { get; private set; }

        private readonly int[][] _orders; // display index -> original index
        private readonly int[] _answers;  // original-index answer per question (-1 = none)
        private readonly bool[] _correct;

        public QuestSession(Mission mission, int seed)
        {
            Mission = mission ?? throw new ArgumentNullException(nameof(mission));
            var rng = new Random(seed);
            _orders = new int[mission.Questions.Count][];
            for (int i = 0; i < _orders.Length; i++)
            {
                int n = mission.Questions[i].Options.Count;
                var order = new int[n];
                for (int k = 0; k < n; k++) order[k] = k;
                for (int k = n - 1; k > 0; k--) { int j = rng.Next(k + 1); (order[k], order[j]) = (order[j], order[k]); }
                _orders[i] = order;
            }
            _answers = new int[mission.Questions.Count];
            for (int i = 0; i < _answers.Length; i++) _answers[i] = -1;
            _correct = new bool[mission.Questions.Count];
        }

        public void Start()
        {
            if (State != QuestSessionState.NotStarted) return;
            if (QuestionCount == 0) { State = QuestSessionState.Completed; return; }
            CurrentIndex = 0;
            State = QuestSessionState.AwaitingAnswer;
        }

        public Question CurrentQuestion => CurrentIndex >= 0 && CurrentIndex < QuestionCount ? Mission.Questions[CurrentIndex] : null;

        /// <summary>Options of the current question in display (shuffled) order.</summary>
        public List<string> CurrentOptions()
        {
            var q = CurrentQuestion;
            var list = new List<string>();
            if (q == null) return list;
            foreach (var original in _orders[CurrentIndex]) list.Add(q.Options[original]);
            return list;
        }

        public AnswerFeedback SubmitAnswer(int displayIndex)
        {
            if (State != QuestSessionState.AwaitingAnswer) throw new InvalidOperationException("Not awaiting an answer");
            var q = CurrentQuestion;
            var order = _orders[CurrentIndex];
            if (displayIndex < 0 || displayIndex >= order.Length) throw new ArgumentOutOfRangeException(nameof(displayIndex));
            int original = order[displayIndex];
            bool ok = original == q.CorrectAnswerIndex;
            _answers[CurrentIndex] = original;
            _correct[CurrentIndex] = ok;
            int xp = 0;
            if (ok)
            {
                CorrectCount++;
                xp = Math.Max(5, Math.Min(50, q.XpReward));
                RunningXp += xp;
            }
            State = QuestSessionState.ShowingFeedback;
            return new AnswerFeedback
            {
                IsCorrect = ok,
                SelectedDisplayIndex = displayIndex,
                CorrectDisplayIndex = Array.IndexOf(order, q.CorrectAnswerIndex),
                Explanation = q.Explanation,
                XpForQuestion = xp,
            };
        }

        /// <summary>Advances to the next question; returns false when the mission is finished.</summary>
        public bool Next()
        {
            if (State != QuestSessionState.ShowingFeedback) return State != QuestSessionState.Completed;
            CurrentIndex++;
            if (CurrentIndex >= QuestionCount) { State = QuestSessionState.Completed; return false; }
            State = QuestSessionState.AwaitingAnswer;
            return true;
        }

        public bool IsLastQuestion => CurrentIndex == QuestionCount - 1;

        public List<int> OriginalAnswers() => new List<int>(_answers);

        public MissionReward AttemptReward()
        {
            var xp = new List<int>();
            foreach (var q in Mission.Questions) xp.Add(q.XpReward);
            return ProgressionRules.AttemptReward(xp, _correct, Mission.IsFinalChallenge);
        }

        /// <summary>Per-question review for the results screen.</summary>
        public List<(Question question, int answered, bool correct)> Review()
        {
            var list = new List<(Question, int, bool)>();
            for (int i = 0; i < QuestionCount; i++) list.Add((Mission.Questions[i], _answers[i], _correct[i]));
            return list;
        }
    }
}
