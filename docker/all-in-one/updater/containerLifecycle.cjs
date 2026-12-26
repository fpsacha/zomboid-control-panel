function isMissingContainerError(error) {
  return /No such (?:container|object)/i.test(error?.message || "");
}

async function recreatePanelContainer(panelContainer, composeArgs, runCommand) {
  try {
    await runCommand("docker", ["inspect", panelContainer]);
  } catch (error) {
    if (!isMissingContainerError(error)) throw error;
    await runCommand("docker", ["compose", ...composeArgs]);
    return;
  }

  // The compose file's stop_grace_period: the panel may take 90 s to save and
  // quit the game servers, and is killed with them when this runs out.
  await runCommand("docker", ["stop", "-t", "120", panelContainer]);
  await runCommand("docker", ["rm", panelContainer]);
  await runCommand("docker", ["compose", ...composeArgs]);
}

module.exports = { recreatePanelContainer };