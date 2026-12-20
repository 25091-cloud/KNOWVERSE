using System;
using System.IO;
using Knowverse.Core.Progression;
using UnityEngine;

namespace Knowverse.Data
{
    /// <summary>
    /// Local, offline-first persistence. Writes are atomic (temp file + replace) and the previous
    /// save is kept as a backup, so a crash mid-write never loses progress.
    /// </summary>
    public sealed class SaveSystem
    {
        public PlayerSave Data { get; private set; }
        private readonly string _path;
        private readonly string _backupPath;
        private bool _dirty;
        private float _lastWrite;

        public SaveSystem(string fileName = "knowverse_save.json")
        {
            _path = Path.Combine(Application.persistentDataPath, fileName);
            _backupPath = _path + ".bak";
        }

        public void Load()
        {
            Data = TryRead(_path) ?? TryRead(_backupPath) ?? new PlayerSave();
        }

        private static PlayerSave TryRead(string path)
        {
            try
            {
                if (!File.Exists(path)) return null;
                return PlayerSave.FromJson(File.ReadAllText(path));
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[Knowverse] Could not read save '{path}': {e.Message}");
                return null;
            }
        }

        public void MarkDirty() => _dirty = true;

        /// <summary>Called every frame by Game; batches frequent changes into at most one write per second.</summary>
        public void Tick()
        {
            if (_dirty && Time.unscaledTime - _lastWrite > 1f) SaveNow();
        }

        public void SaveNow()
        {
            if (Data == null) return;
            try
            {
                string tmp = _path + ".tmp";
                File.WriteAllText(tmp, Data.ToJson());
                if (File.Exists(_path)) File.Copy(_path, _backupPath, true);
                if (File.Exists(_path)) File.Delete(_path);
                File.Move(tmp, _path);
                _dirty = false;
                _lastWrite = Time.unscaledTime;
            }
            catch (Exception e)
            {
                Debug.LogError("[Knowverse] Save failed: " + e.Message);
            }
        }

        public void ResetProgress(bool keepSettings = true)
        {
            var settings = Data?.Settings;
            Data = new PlayerSave();
            if (keepSettings && settings != null) Data.Settings = settings;
            SaveNow();
        }
    }
}
