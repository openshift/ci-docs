---
title: "Images in CI"
description: Debugging the issues about the images in CI.
---

This page explains how the images in CI are stored and referenced in the tests.

## QCI

[QCI](/how-tos/use-registries-in-build-farm/#summary-of-available-registries),
the image repository `quay.io/openshift/ci`, stores all images used in OpenShift CI.
There are the following kinds images in `QCI`:
- [promoted](/architecture/ci-operator/#publishing-container-images) by CI jobs, or
- [mirrored from external repositories](/how-tos/external-images/).

During runtime, `ci-operator` will _eventually_ resolve any reference 
of an image stream tag in CI with the image in `QCI`.
For example, the tag `ocp/4.5:base` in the following `ci-operator`'s configuration
is meant actually to use `quay.io/openshift/ci:ocp_4.5_base`.

```yaml
base_images:
  base:
    name: "4.5"
    namespace: "ocp"
    tag: "base"
```

Only Test-Platform members and their automation have access to `QCI` directly.

## QCI-APPCI

The [reverse-proxy](https://github.com/openshift/release/blob/main/clusters/app.ci/assets/admin_qci-appci.yaml) (`quay-proxy.ci.openshift.org`) `QCI-APPCI` of `QCI` is the face of the images in QCI for human users and the 3rd party applications.
Its existence is due to the fact that it delegates the access control of the images in `QCI` to the `RBAC`s on `app.ci`, i.e.,
human users and the service accounts on `app.ci` can pull images in `QCI` via `QCI-APPCI`.


For example, the above `base` image will lead to a tag specified in [the `pipeline` image stream](/architecture/ci-operator/#referencing-images):

```yaml
apiVersion: image.openshift.io/v1
kind: ImageStream
metadata:
  name: pipeline
  namespace: ci-op-j80rqjq0
spec:
  tags:
  - from:
      kind: DockerImage
      name: quay-proxy.ci.openshift.org/openshift/ci:ocp_4.5_base
    name: base
```

## QCI Image Mirroring

The [shared build-cluster mirror configuration](https://github.com/openshift/release/blob/main/clusters/build-clusters/build-shared/assets/qci-image_mirror.yaml) uses `ImageTagMirrorSet` and `ImageDigestMirrorSet` to direct pulls for `quay-proxy.ci.openshift.org/openshift/ci` to `quay.io/openshift/ci`.
The [QCI pull-through cache manifest](https://github.com/openshift/release/blob/main/clusters/core-ci/quayio-pull-through-cache/qci-pull-through-cache-us-east-1.yaml) is maintained separately on `core-ci`.

## The Integrated Image Registry on APP.CI

The integrated image registry on `app.ci`, `registry.ci.openshift.org`, had been the authoritative central CI registry
before `QCI` took over that role. Humans and integrations pull from [QCI via quay-proxy](/how-tos/use-registries-in-build-farm/);
do not treat `registry.ci.openshift.org` as the source of truth.

- **Non-payload** promotion is QCI-only — no new app.ci ImageStream tags / blob copies for those images.
- **Payload** namespaces (`ocp`, `ocp-priv`, `origin`) keep app.ci ImageStream tags as **references to QCI digests** (source-refs), not a second full copy of every layer on `registry.ci.openshift.org`.
- **Emergency only:** Test Platform can backfill a tag from QCI onto app.ci via `qciToAppCIImages` in the [ci-images-mirror config](https://github.com/openshift/release/blob/main/core-services/image-mirroring/_config.yaml); sources must be QCI / quay-proxy, never an arbitrary registry.

User walkthrough: [How promotion works](/how-tos/use-registries-in-build-farm/#how-promotion-works).

## Troubleshooting

Most issues related to the images in the CI tests are caused by failures of referencing images.
The `imagestreams.json` and `ci-operator.log` in the Prow job's artifacts usually provide more details about the error.
The typical troubleshooting procedure is to figure out why the error happened.

For instance, the `message` on a `tag` from the underlying image stream's `status` shows 

> dockerimage.image.openshift.io "quay.io/openshift/ci:ocp_builder_rhel-9-golang-1.21-ci-build-root-multi-openshift-4.16" not found

In this case, we will verify if the error can be reproduced by `podman pull` command.
If positive, we need to find out how the image is created.
As mentioned in [the `QCI` section above](/internals/images-in-ci/#qci), the images in `QCI` are
either promoted or mirrored.
The utility `make explain` from [ci-tools](https://github.com/openshift/ci-tools/tree/master/cmd/promoted-image-governor#explain)
is helpful for the first case and there should be some clue in [ci-images-mirror](https://github.com/openshift/ci-tools/tree/master/cmd/ci-images-mirror)'s [configuration](https://github.com/openshift/release/blob/main/core-services/image-mirroring/_config.yaml)
for the 2nd.

Mostly, the not-found image is either not promoted yet or not mirrored yet.
In the first case, we can trigger the job that promotes the missing image.
In the 2nd one, we need to check if the error in pod log of ci-images-mirror which triggers an alert as well.
See the [SOP](https://github.com/openshift/release/blob/main/docs/dptp-triage-sop/misc.md#quay-io-image-mirroring-failures) of the corresponding alert.
