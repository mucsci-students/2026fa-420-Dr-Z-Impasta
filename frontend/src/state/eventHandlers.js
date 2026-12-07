/**
 * The Configuration Editor's actions. Every server call goes through `api` (client.js).
 *
 * The handlers follow one of two rules:
 * - Editor actions take the setters for the messages they show, and resolve to true if the
 *   change went through or false if not (the reason is on screen). Known gaps, kept as they
 *   were: when the server can't be reached, loadFile, confirmLoad, startNewConfig and
 *   undo/redo reject, and item and time-slot edits resolve to false without a message.
 *   startNewConfig also rejects if the starter file can't be fetched.
 * - validateConfig and saveConfig are also used by the chat, which shows results its own
 *   way. They work like `api`: they resolve with the result and reject with an ApiError (or,
 *   for saveConfig, an Error if the file couldn't be written).
 */
import { api } from "../api/client.js";
import { saveFile } from "../files.js";
import { ConfigFileOriginator, ConfigFileHistory } from "./configEditorMemento";

const ORIGINATOR = new ConfigFileOriginator();

let HISTORY = null;
let STATE_HISTORIES = {};

const history = () => (HISTORY ??= new ConfigFileHistory(ORIGINATOR));

/** Show an error above ConfigEditor's banner, with a button that dismisses it. */
const showPageError = (setError, error, title) =>
  setError({ error, title, onDismiss: () => setError(null) });

/** The error to show, with `message` in place of the API's own text when the server can't be reached. */
const unreachableAs = (error, message) => (error.code === "network_error" ? { message } : error);

// How many snapshots the undo and redo histories hold (0 before the first load).
export const undoStepCount = () => {
  if(HISTORY != null)
    return (HISTORY.getSnapshots()).length;
  else
    return 0;
};

export const redoStepCount = () => {
  if(HISTORY != null)
    return (HISTORY.getCurrSnapshots()).length;
  else
    return 0;
};

// Snapshots are made and restored only by the originator (the Memento pattern): it turns
// the configuration into a memento with storeFile() and back with restore(), and HISTORY
// (the caretaker) keeps the mementos without looking inside them.

// Record a snapshot of `content` on the undo history, or on the redo history.
export const recordUndoStep = (content) => {
  ORIGINATOR.set(content);
  history().push(ORIGINATOR.storeFile());
	console.log(history());
};

const recordRedoStep = (content) => {
  ORIGINATOR.set(content);
  history().pushToCurr(ORIGINATOR.storeFile());
};

export const undo = async(currDoc, filename, setError, setPendingLoad) => {
  const memento = history().pop();
  if(memento == undefined) return false;

  // push snapshot of current state, before undoing, to redo-action's history array
  recordRedoStep(currDoc);

  ORIGINATOR.restore(memento);
  return sendLoad(filename, JSON.stringify(ORIGINATOR.doc), true, setError, setPendingLoad);
};

export const redo = async(currDoc, filename, setError, setPendingLoad) => {
  const memento = history().popCurr();
  if(memento == undefined) return false;

  // push snapshot of current state, before re-doing, to undo-action's history array
  recordUndoStep(currDoc);

  ORIGINATOR.restore(memento);
  return sendLoad(filename, JSON.stringify(ORIGINATOR.doc), true, setError, setPendingLoad);
};


export const setConfigHistory = async (setError) => {
	// setConfigHistory() retrieves changes 
	// made to the config file by the backend 
	// (like the AI chatbot) and adds them to the history

	try {
		const doc = await api.chat.getHistoryData();

		//Handles case if the AI made an edit 
		//before an initial config file was loaded in
		if(HISTORY == null) {
			ORIGINATOR.set(JSON.parse(JSON.stringify(doc)));
			HISTORY = new ConfigFileHistory(ORIGINATOR);
		}

		else if(doc && Object.keys(doc).length > 0) {
			recordUndoStep(doc);
		}
		return true;
	} 
	catch(error) {
		
		showPageError(setError, error, error.code);
		return false;
	}
};

export const userSignsSubmit = async(event, setMessage, isSignUp, setError, setCredentialsValid) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const username = data.get("username");
  const password = data.get("password");
  const result = isSignUp
    ? await createUser(username, password, setError)
    : await authenticateUser(username, password, setError);
  const successful = result === true;
  setCredentialsValid(successful);

  if (!successful) {
    if (result?.code === "accounts_unavailable") {
      setMessage(
	'Accounts are unavailable, so sign-in and account creation will not work. Read the "Accounts and saved states" section in README to configure them.',
      );
    } else {
      setMessage(
	isSignUp ? result?.message || "Could not create account." : "Invalid login.",
      );
    }
   return false;

  } else {
    return true;

  }
};

export const isLoggedIn = async(setError) => {
	try {
		const user_status = await api.account.status();

		if(user_status.user == null)
			return false;
		else
			return true;
	}
	catch(error) {
		showPageError(setError, error, "Couldn't create user");
		return false;
	}
};

export const clearHistory = () => {
	ORIGINATOR.set();
	HISTORY = null;
	return true;

};

export const setHistory = async (setError, stateId = Number.NEGATIVE_INFINITY) => {
	const doc = await api.config.get();
	ORIGINATOR.set(doc["document"]);
	HISTORY = new ConfigFileHistory(ORIGINATOR);
    /*try {
	    if(stateId == Number.NEGATIVE_INFINITY 
		    || STATE_HISTORIES[stateId] == undefined) {
	    	const doc = await api.config.get();
	    	ORIGINATOR.set(doc["document"]);
	    	HISTORY = new ConfigFileHistory(ORIGINATOR);
	    }

	    else {
		clearHistory();

		const restoreHist = STATE_HISTORIES[stateId];
		HISTORY = ConfigFileHistory.copy(
			restoreHist.getSnapshots(), 
			restoreHist.getCurrSnapshots()
		);
		ORIGINATOR.set(HISTORY.getLatestMemento());
	    }

	    return true;
    }
    catch(error) {
	    showPageError(setError, error, "Couldn't load history.");
	    return false;
    }*/
};

export const saveStateHistory = (stateId) => {
	/*STATE_HISTORIES[stateId] = ConfigFileHistory.copy(
		HISTORY.getSnapshots(), 
		HISTORY.getCurrSnapshots()
	);*/

};

export const stateClickAction = async(id, refresh, loadStatesRun, setError) => {
	try {
		await api.states.open(id); 
		await refresh(); 
		await loadStatesRun(); 
		return true;
	} 
	catch(error) {
	    showPageError(setError, error, "Couldn't load the state.");
	    return false;
	}
};

export const getCurrStateId = async(setError) => {
	try {
		const states = await api.states.list();
		const currentId = states.states.find(state => state.current === true)?.id;
		return currentId;
	}
	catch(error) {
	    showPageError(setError, error, "Couldn't load the state.");
	    return Number.NEGATIVE_INFINITY;
	}
};

const authenticateUser = async(username, password, setError) => {
	try {
		await api.account.logIn({username, password});
	}
	catch(error) {
		showPageError(setError, error, "Couldn't create user");
		return false;
	}
	return true;

};

const createUser = async(username, password, setError) => {
	try {
		await api.account.signUp({username, password});
	}
	catch(error) {
		showPageError(setError, error, "Couldn't create user");
		return false;
	}
	return true;
};

export const addStateAction = async(title, copy, setError) => {
	try {
		const res = await createState(title, copy, setError);
		
		if(res == true) {
			return true;
		}
	}
	catch(error) {
		showPageError(setError, error, error.code);
		return false;
	}
};

const createState = async(name, copy, setError) => {
	try {
		await api.states.create({name, copyCurrent: copy});
	}
	catch(error) {
		showPageError(setError, error, `Couldn't create ${name}`);
		return false;
	}
	return true;
};


/** Send a file's text to the server, then show what happened. */
const sendLoad = async(filename, content, discardChanges, setError, setPendingLoad) => {
  try {
    await api.config.load({ filename, content, discardChanges });
  } catch(error) {
    if(error.code === "network_error") throw error;   // not shown here
    if(error.code === "unsaved_changes") {
      // Ask first; confirmLoad sends it again if the user agrees
      setPendingLoad({ filename, content, changes: error.extra?.changes ?? [] });
      return false;
    }
    showPageError(setError, error, `Couldn't load ${filename}`);
    return false;
  }

  setError(null);

  //only set the memento objects on initial load
  if(HISTORY == null) {
    ORIGINATOR.set(JSON.parse(content));
    HISTORY = new ConfigFileHistory(ORIGINATOR);
  }

  return true;
};

export const loadFile = async(event, setLoadingFile, setError, setPendingLoad) => {
  const file = event.target.files[0];
  event.target.value = "";   // so choosing the same file again still triggers onChange
  if(!file) return false;

  setLoadingFile(true);
  try {
    let content;
    try {
      content = await file.text();
    } catch {
      showPageError(setError, { message: `${file.name} couldn't be read. Check that the file still exists and you can open it.` }, `Couldn't load ${file.name}`);
      return false;
    }
    return await sendLoad(file.name, content, false, setError, setPendingLoad);
  } finally {
    setLoadingFile(false);
  }
};

/** The user agreed to discard their unsaved changes: load the same file again. */
export const confirmLoad = async(pending, setPendingLoad, setLoadingFile, setError) => {
  setPendingLoad(null);
  setLoadingFile(true);
  try {
    return await sendLoad(pending.filename, pending.content, true, setError, setPendingLoad);
  } finally {
    setLoadingFile(false);
  }
};

export const startNewConfig = async(setLoadingFile, setError, setPendingLoad) => {
  setLoadingFile(true);

  // The starter file is served next to the GUI, not by the API, so this is a plain
  // fetch(). send() would pass it to Python in the browser build, which doesn't serve it.
  const content = await fetch('/new_config.json')
    .then(response => {
      if (!response.ok) throw new Error('Failed to load config');
      return response.text();
    });

  const filename = "unnamed.json"
  try {
    return await sendLoad(filename, content, false, setError, setPendingLoad);
  }
  finally {
    await new Promise(resolve => setTimeout(resolve, 2000));
    setLoadingFile(false);
  }
};

/** Check the whole configuration now. Resolves to the report: `{ status, valid, issues, checked_at }`. */
export const validateConfig = async() => {
  const { report } = await api.config.validate();
  return report;
};

/**
 * Export the configuration, ask where to save it, then tell the server it was saved.
 * Resolves to true if saved, or false if the user closed the save dialog. An invalid
 * configuration rejects with an ApiError whose `issues` say what to fix.
 */
export const saveConfig = async() => {
  const { content, filename, revision } = await api.config.exportFile();
  const saved = await saveFile({ suggestedName: filename, content });
  if(!saved) return false;
  await api.config.markSaved({ revision, filename });
  return true;
};

/** Send one edit from a dialog. On success close the dialog; on failure show why in it. */
const applyEdit = async(request, setEditing, setLocalError) => {
  try {
    await request();
  } catch(err) {
    if(err.code !== "network_error") setLocalError(err);   // an unreachable server isn't shown
    return false;
  }
  setEditing(null);
  setLocalError(null);
  return true;
};

export const saveItem = async(editing, draft, setEditing, setLocalError) => {
  const { area, index } = editing;
  return applyEdit(
    () => (index == null ? api.config.add(area, draft) : api.config.replace(area, index, draft)),
    setEditing,
    setLocalError,
  );
};

/**
 * A class pattern's On/Off switch, which flips its `disabled` field. Always applied (force),
 * so patterns can be turned off in any order; if that leaves the configuration with
 * problems, the banner lists them. A failure is shown at the top of the page (`setError`),
 * since no dialog is open.
 */
export const togglePatternDisabled = async(index, pattern, setError) => {
  try {
    await api.config.replace("patterns", index, { ...pattern, disabled: !pattern.disabled }, true);
  } catch(err) {
    showPageError(setError, unreachableAs(err, "The server couldn't be reached. The class pattern was not changed."), "Couldn't change the class pattern");
    return false;
  }
  setError(null);
  return true;
};

/** `force`: the user confirmed the delete after the dialog warned what it breaks. */
export const deleteItem = async(deleting, setDeleting, setEditing, setLocalError, force = false) => {
  try {
    await api.config.remove(deleting.area, deleting.index, force);
  } catch(err) {
    setLocalError(unreachableAs(err, "The server couldn't be reached. Nothing was deleted."));
    return false;   // keep the dialog open so the reason stays visible
  }
  setLocalError(null);
  setDeleting(null);
  setEditing(null);
  return true;
};

export const updateTimeSlots = async(vals, setEditing, setLocalError) =>
  applyEdit(() => api.config.updateTimeSlots(vals), setEditing, setLocalError);

export const updateSettings = async(vals, setSettingsError) => {
  try {
    await api.config.updateSettings(vals);
  } catch(err) {
    setSettingsError(unreachableAs(err, "The server couldn't be reached. The change was not applied."));
    return false;
  }
  setSettingsError(null);
  return true;
};
