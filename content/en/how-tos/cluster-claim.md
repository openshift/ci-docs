---
title: "Creating a Cluster Pool"
description: How to create a cluster pool from which a job can claim a cluster.
datatables: true
custom_js:
  - cluster-pools
---

`ci-operator` [allows](https://docs.ci.openshift.org/architecture/ci-operator/#testing-with-a-cluster-from-a-cluster-pool)
CI jobs that need an OCP cluster for testing to claim a pre-installed one from so-called _"cluster pools"_
using [Hive](https://github.com/openshift/hive). This document describes how to set up custom pools backed by custom
cloud platform accounts owned by users or teams that want their jobs to use clusters provisioned with these custom
accounts.

## Prerequisites

* Verify that the cloud platform you want to use is supported
  by [Hive](https://github.com/openshift/hive#supported-cloud-providers)
* [Configure the cloud account](https://docs.redhat.com/en/documentation/openshift_container_platform/4.7/html/installing/installing-preparing):
  Hive does not require more configuration of the cloud account than installing an OpenShift cluster. Make sure that the
  account has quotas for the pools to contain the desired number of clusters.

## Instructions

The OpenShift CI Hive instance is deployed on a dedicated OpenShift cluster, called `hosted-mgmt` and all resources involved in
creating and running a custom cluster pool need to be created there. This is done via GitOps in the `openshift/release`
repository.

### Prepare Your Cloud Platform Credentials

The cloud platform credentials used to install clusters for the pool need to be available on the `hosted-mgmt` cluster
as a Kubernetes Secret. This is done by creating a secret in Google Secret Manager (GSM) and configuring a bundle in
`gsm-config.yaml` that syncs it to the cluster.

1. Set up a collection and create the secret in GSM with the necessary credential fields. The specific fields depend on
   the cloud platform; consult the
   Hive [Cloud Credentials](https://github.com/openshift/hive/blob/master/docs/using-hive.md#cloud-credentials)
   document. See [Adding a New Secret to CI](/how-tos/adding-a-new-secret-to-ci-gsm/) (Steps 1 and 2) for how to
   create a collection and add secrets to it.

2. Open a PR to the [`openshift/release`](https://github.com/openshift/release) repo adding a bundle entry to
   [`core-services/ci-secret-bootstrap/gsm-config.yaml`](https://github.com/openshift/release/blob/main/core-services/ci-secret-bootstrap/gsm-config.yaml)
   with `sync_to_cluster: true` targeting the `hosted-mgmt` cluster and your pool's
   namespace. See [Infrastructure bundles](/how-tos/adding-a-new-secret-to-ci-gsm/#infrastructure-bundles-sync_to_cluster)
   for more details on `sync_to_cluster` bundles.

   ```yaml
     - name: <your-pool-name>-aws-credentials
       gsm_secrets:
         - collection: <your-collection>
           group: <your-group>
           fields:
             - aws_access_key_id
             - aws_secret_access_key
       sync_to_cluster: true
       targets:
         - cluster: hosted-mgmt
           namespace: <your-pool-name>-cluster-pool
   ```

   The `namespace` in `targets` must match the `metadata.namespace` of your `ClusterPool` resource.
   `${team}-cluster-pool` is a good baseline name for your pool namespace.

3. Once the PR is merged, the `ci-secret-bootstrap` job will sync the secret to the cluster.
   This may take 1–2 hours.

### Create a Directory for Your Manifests

1. In the openshift/release repository, create a folder in
   the [`clusters/hosted-mgmt/hive-pools-ci-tools/`](https://github.com/openshift/release/tree/main/clusters/hosted-mgmt/hive-pools-ci-tools) directory that will
   contain manifests of all your resources (
   see [`openshift-ci`](https://github.com/openshift/release/tree/main/clusters/hosted-mgmt/hive-pools-openshift-ci) as an
   example).

2. Create `OWNERS` file in the directory to allow your teammates make and approve changes.
3. Create a manifest for the namespace that will hold your Hive resources (the namespace name must match the one in your
   [gsm-config.yaml bundle targets](#prepare-your-cloud-platform-credentials)) and [set up RBACs](/how-tos/rbac/) for the pool
   owners to debug on the `hosted-mgmt` cluster:

```console
$ make TEAM=team new-pool-admins

# ${team}-cluster-pool is assumed to be the namespace name as described above
# modify manually if you chose another name
$ cat clusters/hosted-mgmt/hive/pools/team/admins_team-cluster-pool_rbac.yaml
apiVersion: v1
items:
- apiVersion: v1
  kind: Namespace
  metadata:
    name: team-cluster-pool
# hive-cluster-pool-admin contains the permission of accessing all resources created for a pool
# https://github.com/openshift/hive/blob/master/clusterpools.md#managing-admins-for-cluster-pools
- apiVersion: rbac.authorization.k8s.io/v1
  kind: RoleBinding
  metadata:
    name: team-pool-admins
    namespace: team-cluster-pool
  roleRef:
    apiGroup: rbac.authorization.k8s.io
    kind: ClusterRole
    name: hive-cluster-pool-admin
  subjects:
  - apiGroup: rbac.authorization.k8s.io
    kind: Group
    name: team-pool-admins
# The pool owners need the following cluster permissions to select namespaces created for their pools
- apiVersion: rbac.authorization.k8s.io/v1
  kind: ClusterRoleBinding
  metadata:
    name: team-pool-admins
  roleRef:
    apiGroup: rbac.authorization.k8s.io
    kind: ClusterRole
    name: cluster-namespace-view
  subjects:
  - apiGroup: rbac.authorization.k8s.io
    kind: Group
    name: team-pool-admins
kind: List
metadata: {}
```

### Create a Manifest for Your Cluster Pool

Create a manifest for your cluster pool. The `ClusterPool` resource specification is available
at [Hive's documentation](https://pkg.go.dev/github.com/openshift/hive/apis@master/hive/v1#ClusterPool); consult that
document for more information about individual fields.

```yaml
apiVersion: hive.openshift.io/v1
kind: ClusterPool
metadata:
  name: dptp-demo-cluster-pool # name is not relevant but of course must be unique
  namespace: dptp-demo-cluster-pool # the namespace name must match the one in your gsm-config.yaml bundle targets
  labels: # architecture, cloud, owner, product, version are used to filter out a pool when a job claims a cluster
    architecture: amd64
    cloud: aws
    product: ocp
    owner: dptp-demo
    version: "4.7"
    version_lower: "4.7.0-0" # optional: lower bound for automatically updated imageset; required if version_upper is set
    version_upper: "4.8.0-0" # optional: upper bound for automatically updated imageset; required if version_lower is set
spec:
  baseDomain: dptp-demo.openshift.org # the base domain to install the cluster
  imageSetRef:
    name: ocp-4.7.0-amd64 # the name of the imageSet which determines the image to install the cluster; will be automatically updated if `version_*` labels are set
  installConfigSecretTemplateRef:
    name: dptp-demo-install-config # the name of the secret with an installation config for the installer
  skipMachinePools: true
  platform:
    aws:
      credentialsSecretRef:
        name: demo-aws-credentials # the name of the secret with the credentials of the cloud account
      region: us-east-1
  pullSecretRef:
    name: pull-secret
  size: 1 # the number of clusters that Hive should keep provisioned and waiting for use.
  maxSize: 10 # the maximum number of clusters that can exist at the same time.
```

Pay attention to the following stanzas:

1. `metadata.labels`: These labels will be used by jobs to specify what cluster they want to obtain for their testing.
2. `spec.baseDomain`: A base domain for all clusters created in this pool. This is the domain for which you created a
   hosted zone when configuring the cloud platform account (see [prerequisites](#prerequisites)).
3. `spec.imageSetRef`: A reference to a `ClusterImageSet` in the cluster that determines the exact version of clusters
   created in the pool. `ClusterImageSets` are cluster-scoped resources and their manifests are present
   in [`clusters/hosted-mgmt/hive-pools-ci-tools`](https://github.com/openshift/release/tree/main/clusters/hosted-mgmt/hive-pools-ci-tools) directory. Either
   select one of the already available, or create a new one. DPTP maintains a set of `ClusterImageSets` that are
   regularly bumped to most recent released OCP versions.
4. `spec.installConfigSecretTemplateRef`: a reference to a `Secret` that serves as an installation config template. See
   the [below section](#create-a-manifest-for-your-install-config-template-secret) for more information.
5. `spec.platform.$CLOUD.credentialsSecretRef`: A reference to the secret you created in
   the [Prepare your cloud platform credentials](#prepare-your-cloud-platform-credentials) section.
6. `pullSecretRef.name`: Must be kept `pull-secret`. OpenShift CI will populate your namespace with this secret that
   contains all pull secrets necessary to install an OCP cluster. This is automatic: you do not need to create this
   secret or add it to `gsm-config.yaml`.

#### Sizing Your Cluster Pool

Hive maintains the number of clusters in the pool as specified by its `size`. A provisioned cluster will
be [hibernating](https://github.com/openshift/hive/blob/master/docs/hibernating-clusters.md) after staying idled for
some time and can be woken up if a job claims it. Hive removes it from the pool once it is claimed and creates a new
cluster to maintain the pool's `size`. The cluster will be destroyed 4 hours after it is claimed. If several jobs file
claims from one `ClusterPool` simultaneously, Hive will fulfill all claims until the number of living clusters reaches
the pool's `maxSize`.

All live and hibernated clusters consume resources in the cloud account, so your `maxSize` should be set according to
your cloud platform limits and quotas and presence of other cluster pools or other resource consumption in your cloud
platform account.

### Create a Manifest for Your Install Config Template Secret

This secret is used via a reference from the [`ClusterPool` resource](#create-a-manifest-for-your-cluster-pool) and
allows customizing the cluster, such as setting the number of workers or the type of instances. It is usually not
necessary to keep this manifest actually secret as it often does not contain anything sensitive.

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: dptp-demo-install-config
  namespace: dptp-demo-cluster-pool
stringData:
  install-config.yaml: |
    apiVersion: v1
    compute:
    - architecture: amd64
      hyperthreading: Enabled
      name: worker
      platform: {}
      replicas: 3
    controlPlane:
      architecture: amd64
      hyperthreading: Enabled
      name: master
      platform: {}
      replicas: 3
    metadata:
      name: test01
    networking:
      clusterNetwork:
      - cidr: 10.128.0.0/14
        hostPrefix: 23
      machineNetwork:
      - cidr: 10.0.0.0/16
      networkType: OVNKubernetes
      serviceNetwork:
      - 172.30.0.0/16
    publish: External
type: Opaque
```

### Submit a PR to openshift/release

Submit a PR to openshift/release with all your new manifests. After the PR merges, the manifests are committed to the
cluster and Hive starts installing clusters for your pool.

### Use the Cluster Pool from a CI Job

After the pool manifests are applied on the `hosted-mgmt` cluster, the cluster pool can by used by CI jobs by setting
a `cluster_claim` stanza with values matching the labels on the pool:

```yaml
tests:
- as: some-test
  cluster_claim:
    architecture: amd64
    cloud: aws
    owner: dptp-demo
    product: ocp
    timeout: 1h0m0s
    version: "4.7"
...
```

For more details about tests that run on claimed clusters, see
the [testing with a cluster from a cluster pool](/architecture/ci-operator/#testing-with-a-cluster-from-a-cluster-pool)
document.

## Troubleshooting Cluster Pools

See the [upstream documentation](https://github.com/openshift/hive/blob/master/docs/troubleshooting.md#clusterpools) for general troubleshooting information for ClusterPools.

For information specific to ClusterPools in OpenShift CI, read on.

### Accessing Cluster Installation logs
The cluster pools are maintained by Hive behind the scenes, so installation failures, cloud platform account
misconfigurations and similar issues are not exposed to actual CI jobs: the jobs will simply never successfully claim a
cluster if Hive fails to install them.

The installation logs can be found in the `hive` container logs with the following commands:

```console
# filter out the namespaces with the cluster pool's name
$ pool_name=dptp-demo-cluster-pool
$ oc get namespace --selector hive.openshift.io/cluster-pool-name=${pool_name}
dptp-demo-cluster-pool-pclkt              Active   16m

# get the provision pod name
$ oc get pod --namespace dptp-demo-cluster-pool-pclkt
NAME                                                            READY   STATUS     RESTARTS   AGE
dptp-demo-cluster-pool-pclkt-0-h5tml-provision-m2pp9   1/3     NotReady   0          18m
...

# access the logs
$ namespace=$(oc get namespaces --selector hive.openshift.io/cluster-pool-name=${pool_name} -o custom-columns=":metadata.name"  --no-headers | head -n 1)
$ pod=$(oc --namespace $namespace get pod --sort-by=.metadata.creationTimestamp -l hive.openshift.io/cluster-deployment-name=$namespace --no-headers -o custom-columns=":metadata.name" | head -n 1)
$ oc --namespace $namespace logs $pod -c hive
```

### Rotating Cloud Credentials

If we need to rotate cloud credentials, the best practice is

- Scale down the size of each pool using the credentials to 0 and wait for all `ClusterDeployments` from those pools to go away;
- Rotate the credentials on the cloud and modify the secret containing the credentials
- Scale up the pools to their original sizes

If the secret has been updated with the new credentials and the old ones are no longer valid and there are some clusters provisioned with the old credentials, Hive is not able to deprovision those clusters and they consume the pool size. To fix this, the owner of those pool has to manually update the secret of the cloud credentials in the namespace created for those clusters.

### Configuring Install Attempts Limit

Hive keeps retrying on provisioning a new cluster until it succeeds.
As a result, the retry could go indefinitely, for example, if there is a bug from the OpenShift installer.
The ongoing `ClusterDeployment`s are counted in the size of the underlying cluster pool and it could lead
to the situation where all `ClusterDeployment`s are perma-failing and thus no tests get a cluster via claim.

By configuring [`ClusterPools.spec.installAttemptsLimit`](https://pkg.go.dev/github.com/openshift/hive/apis@master/hive/v1#ClusterDeploymentSpec), Hive stops retries after the limit and deletes the failed `ClusterDeployment` and a new `ClusterDeployment` will be created to satisfy the pool's size.

A side effect of this configuration is that the installation logs are gone, with
the failed `ClusterDeployment`, which are useful e.g., for filing installer bugs.

### Configuring Timeout on Awakening a Hibernating Cluster

By configuring [`ClusterPools.spec.hibernationConfig.resumeTimeout`](https://pkg.go.dev/github.com/openshift/hive/apis@master/hive/v1#HibernationConfig), Hive stops waiting after the specified time on waking up a hibernating cluster, considers it broken and replaces it. If not set, Hive will keep waiting until it succeeds.

### Renaming a Cluster Pool

After the PR that renames a cluster pool gets merged, the new pool will be created while the old one still exists on the cluster.
Because the automation which does the GitOps with the manifests does not support removal,
please contact us if we need to delete a cluster pool that is no longer needed.

To avoid hitting the resource limits on the cloud, it is suggested to downscale the cluster pool to zero in a separate PR before renaming it.

## Existing Cluster Pools

The following table shows the existing cluster pools that a user can claim a cluster from. Each pool defines a set of
characters about the clusters that are provisioned out of it. For instance, the cluster
pool `ci-ocp-4-6-amd64-aws-us-east-1` is composed of OCP 4.6 clusters on AWS's `us-east-1` region. The values of
**READY**, **STANDBY**, **SIZE** and **MAX SIZE** are taken
from [the status and the specification of each pool](https://pkg.go.dev/github.com/openshift/hive/apis@master/hive/v1#ClusterPool)
. Clicking <img src="/caret_right_icon.png" alt="details button"> shows the more
details of the cluster pool, such as the release image that is used for provisioning a cluster and the labels defined on
the pool. The Search box can filter out the pools according to the given keyword.

The cluster pools owned by `openshift-ci` are for OpenShift workloads, maintained by DPTP,
and they can be used by any tests in the `openshift` org. Pools with different owners should be used only with
knowledge and approval of their owner. This is not currently programmaticaly enforced
but it will be soon.

{{< rawhtml >}}

<table id="table_pools" class="display" style="width:100%">
    <thead>
        <tr>
            <th></th>
            <th>NAMESPACE</th>
            <th>NAME</th>
            <th>READY</th>
            <th>STANDBY</th>
            <th>SIZE</th>
            <th>MAX SIZE</th>
            <th>IMAGE SET</th>
            <th>OWNER</th>
        </tr>
    </thead>
</table>
{{< /rawhtml >}}

{{< alert title="Info" color="info" >}} The cluster pools in namespace `fake-cluster-pool` are for DPTP's internal
usage, such as e2e tests for the pool feature of `ci-operator`. For example, the claims against the
pool `fake-ocp-4-7-amd64-aws` are annotated with `hive.openshift.io/fake-cluster: "true"` which tells Hive to return a
syntactically correct `kubeconfig` right away without provisioning any cluster. {{< /alert >}}
