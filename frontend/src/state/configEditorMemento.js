class ConfigFileMemento {

  constructor(doc) {
    this.doc = structuredClone(doc);
  }

  getFile() {
    return this.doc;
  }

}

class ConfigFileOriginator {

  constructor() {
    this.doc = "";
  }

  set(newDoc) {
    this.doc = newDoc;
  }

  storeFile() {
    return new ConfigFileMemento(this.doc);
  }

  restore(memento) {
    this.doc = memento.getFile();
  }

}

class ConfigFileHistory {

  constructor(originator) {
    // snapshots of state of config file before changes are saved
    this.snapshots = originator.doc == "" ? [] : [originator.storeFile()];

    // snapshots of state of config file after changes are saved
    this.currSnapshots = this.snapshots.length > 0 ? [this.snapshots[0]] : [];
  }

  push(memento) {
    if(!(memento instanceof ConfigFileMemento))
      throw new TypeError("Expected a valid configuration file");

    this.snapshots.push(memento);
  }

  /* If there is more than one element in the array,
   * pop & return the tail of snapshots.
   *
   * If there is only one element, don't pop it, just return it */
  pop() {

    if(this.snapshots.length <= 1) {
      return this.snapshots[0];
    }

    return this.snapshots.pop();
  }

  pushToCurr(memento) {
    if(!(memento instanceof ConfigFileMemento))
      throw new TypeError("Expected a valid configuration file");

    this.currSnapshots.push(memento);
  }

  popCurr() {

    if(this.currSnapshots.length <= 1) {
      return this.currSnapshots[0];
    }

    return this.currSnapshots.pop();
  }

  getMemento(index) {
    return this.snapshots[index];
  }

  getSnapshots() {
    return this.snapshots;
  }

  getCurrSnapshots() {
    return this.currSnapshots;
  }
}


export { ConfigFileMemento, ConfigFileOriginator, ConfigFileHistory };

/*
class ConfigFileMemento {

  constructor(doc) {
    this.doc = structuredClone(doc);
  }

  getFile() {
    return this.doc;
  }

  static copy(memento) {
    return new ConfigFileMemento(memento.getFile());
  }

}

class ConfigFileOriginator {

  constructor() {
    this.doc = "";
  }

  set(newDoc) {
    this.doc = newDoc;
  }

  storeFile() {
    return new ConfigFileMemento(this.doc);
  }

  restore(memento) {
    this.doc = memento.getFile();
  }

  getFile() {
    return this.doc;
  }

}

class ConfigFileHistory {

  constructor(originator, snapshots=[], currSnapshots=[]) {

    // snapshots of state of config file before changes are saved
    this.snapshots = originator.getFile() == "" ? snapshots : [originator.storeFile()];

    // snapshots of state of config file after changes are saved
    this.currSnapshots = currSnapshots.length > 0 ? currSnapshots : 
		  (this.snapshots.length > 0 ? [this.snapshots[0]] : 
			  currSnapshots);
  }

  static copy(snapshots, currSnapshots) {
	  return new ConfigFileHistory(new ConfigFileOriginator(), snapshots, currSnapshots);
  }

  push(memento) {
    if(!(memento instanceof ConfigFileMemento))
      throw new TypeError("Expected a valid configuration file");

    this.snapshots.push(memento);
  }

  /* If there is more than one element in the array,
   * pop & return the tail of snapshots.
   *
   * If there is only one element, don't pop it, just return it *
  pop() {

    if(this.snapshots.length <= 1) {
      return this.snapshots[0];
    }

    return this.snapshots.pop();
  }

  pushToCurr(memento) {
    if(!(memento instanceof ConfigFileMemento))
      throw new TypeError("Expected a valid configuration file");

    this.currSnapshots.push(memento);
  }

  popCurr() {

    if(this.currSnapshots.length <= 1) {
      return this.currSnapshots[0];
    }

    return this.currSnapshots.pop();
  }

  getMemento(index) {
    return ConfigFileMemento.copy(this.snapshots[index]);
  }

  getSnapshots() {
    return this.snapshots.map(ConfigFileMemento.copy);
    //const copy = structuredClone(this.snapshots);
    //return copy;
  }

  getCurrSnapshots() {
    return this.currSnapshots.map(ConfigFileMemento.copy);
    //const copy = structuredClone(this.currSnapshots);
    //return copy;
  }

  getLatestMemento() {
    return this.getMemento(this.snapshots.length - 1);
  }
}


export { ConfigFileMemento, ConfigFileOriginator, ConfigFileHistory };
*/
